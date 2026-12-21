import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AdminTenantListQuerySchema,
  AdminTenantDetailParamsSchema,
  AdminTenantDetailResponseSchema,
  AdminTenantGovernanceFlagUpdateRequestSchema,
  AdminTenantGovernanceFlagUpdateResponseSchema,
  AdminTenantListResponseSchema,
  AdminTenantMetricsResponseSchema,
  AdminTenantStatusUpdateRequestSchema,
  AdminTenantVerificationUpdateRequestSchema,
  AdminTenantVerificationUpdateResponseSchema,
  type AdminTenantVerificationUpdateResponse,
  AdminTenantStatusUpdateResponseSchema,
  type AdminTenantDetailResponse,
  type AdminTenantGovernanceFlagUpdateResponse,
  type AdminTenantListResponse,
  type AdminTenantMetricsResponse,
  type AdminTenantStatusUpdateResponse,
} from '@spareparts/contracts/admin';
import { generateULID, type RequestContext } from '@spareparts/contracts';

import { MailService } from '../../mail/mail.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';

function firstQueryValue(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

function normalizeQueryInput(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(
    Object.entries(input as Record<string, unknown>).map(([key, value]) => [
      key,
      firstQueryValue(value),
    ]),
  );
}

function utcStartOfDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

const DAY_MS = 24 * 60 * 60 * 1000;

function utcExclusiveEndOfDate(value: string): Date {
  const date = utcStartOfDate(value);
  date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

/** Platform tenant administration application service. */
@Injectable()
export class TenantAdminService {
  private readonly logger = new Logger(TenantAdminService.name);

  /**
   * Creates the tenant-administration service.
   *
   * @param prisma - Nest-managed Prisma client boundary.
   */
  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
  ) {}

  /**
   * Collects one aggregate-count group inside an RLS-scoped transaction.
   *
   * @param tenantId - Tenant whose aggregates are being collected.
   * @param metric - Stable platform-safe metric-group key used for operational diagnostics.
   * @param collect - Count operations executed on the RLS-scoped transaction client.
   * @returns The aggregate group, or `null` when unavailable; zero remains a valid count.
   */
  private async collectAggregateGroup<Shape>(
    tenantId: string,
    metric: string,
    collect: (tx: Prisma.TransactionClient) => Promise<Shape>,
  ): Promise<Shape | null> {
    try {
      return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) =>
        collect(txUnknown as Prisma.TransactionClient),
      );
    } catch (error) {
      this.logger.warn('Tenant aggregate count unavailable', {
        tenantId,
        metric,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      return null;
    }
  }

  /**
   * Lists tenants using validated platform-safe filters and bounded pagination.
   *
   * @param input - Raw HTTP query-string input.
   * @returns A contract-validated tenant-list response.
   */
  async listTenants(input: unknown): Promise<AdminTenantListResponse> {
    const query = AdminTenantListQuerySchema.parse(normalizeQueryInput(input));
    const where: Prisma.TenantWhereInput = {};

    if (query.q) {
      where.OR = [
        { name: { contains: query.q, mode: 'insensitive' } },
        { id: { contains: query.q, mode: 'insensitive' } },
      ];
    }
    if (query.status) where.status = query.status;
    if (query.created_from || query.created_to) {
      where.createdAt = {};
      if (query.created_from) where.createdAt.gte = utcStartOfDate(query.created_from);
      if (query.created_to) where.createdAt.lt = utcExclusiveEndOfDate(query.created_to);
    }

    // Page contents and total read inside one RLS transaction so both come
    // from a single consistent snapshot under the caller's actor context.
    const [rows, total] = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        // Sequential within the transaction: interactive transactions ride
        // one connection, and concurrent dispatch trips the pg driver's
        // single-query-at-a-time contract.
        const rows = await tx.tenant.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: (query.page - 1) * query.page_size,
          take: query.page_size,
          select: { id: true, name: true, status: true, createdAt: true },
        });
        const total = await tx.tenant.count({ where });
        return [rows, total];
      },
    );

    return AdminTenantListResponseSchema.parse({
      tenants: rows.map((tenant) => ({
        id: tenant.id,
        name: tenant.name,
        status: tenant.status,
        createdAt: tenant.createdAt.toISOString(),
      })),
      pagination: {
        page: query.page,
        pageSize: query.page_size,
        total,
        totalPages: Math.ceil(total / query.page_size),
      },
    });
  }

  /**
   * Returns privacy-safe aggregate tenant lifecycle and creation metrics.
   *
   * @remarks The response contains aggregate counts only. No tenant identifiers,
   * tenant names, customer data, or business records are projected. Creation
   * buckets are continuous UTC calendar days with explicit zero counts.
   *
   * @param auth - Verified platform authentication context.
   * @returns Contract-validated platform tenant metrics.
   */
  async getTenantMetrics(auth: AuthContext): Promise<AdminTenantMetricsResponse> {
    if (auth.scope !== 'platform') {
      throw new ForbiddenException('Platform tenant metrics require a platform context');
    }
    await this.requireTenantReadPermission(auth.accountId);

    const now = new Date();
    const endOfToday = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const start = new Date(endOfToday.getTime() - 29 * DAY_MS);
    const endExclusive = new Date(endOfToday.getTime() + DAY_MS);

    const [statusGroups, creationRows] = await Promise.all([
      this.prisma.db.tenant.groupBy({
        by: ['status'],
        _count: { _all: true },
        orderBy: { status: 'asc' },
      }),
      this.prisma.db.$queryRaw<Array<{ date: string; count: bigint }>>`
        SELECT TO_CHAR("createdAt"::date, 'YYYY-MM-DD') AS date,
               COUNT(*) AS count
        FROM "Tenant"
        WHERE "createdAt" >= ${start}
          AND "createdAt" < ${endExclusive}
        GROUP BY "createdAt"::date
        ORDER BY "createdAt"::date ASC
      `,
    ]);

    const creationCounts = new Map(creationRows.map((row) => [row.date, Number(row.count)]));
    const createdLast30d = Array.from({ length: 30 }, (_, index) => {
      const date = new Date(start.getTime() + index * DAY_MS).toISOString().slice(0, 10);
      return { date, count: creationCounts.get(date) ?? 0 };
    });

    return AdminTenantMetricsResponseSchema.parse({
      generatedAt: now.toISOString(),
      bucketTimezone: 'UTC',
      total: statusGroups.reduce((sum, group) => sum + group._count._all, 0),
      byStatus: statusGroups.map((group) => ({
        status: group.status,
        count: group._count._all,
      })),
      createdLast30d,
    });
  }

  /**
   * Applies one platform-governed tenant lifecycle transition.
   *
   * @param tenantId - Tenant identifier supplied by the authenticated platform route.
   * @param input - Raw JSON mutation body.
   * @param auth - Verified platform authentication context.
   * @param requestContext - Request trust-boundary context containing the correlation ID.
   * @returns The updated tenant and durable audit reference.
   */
  async updateTenantStatus(
    tenantId: string,
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<AdminTenantStatusUpdateResponse> {
    const safeTenantId = AdminTenantDetailParamsSchema.parse({ tenantId }).tenantId;
    const request = AdminTenantStatusUpdateRequestSchema.parse(input);
    await this.requireTenantActionPermission(auth.accountId);

    let ownerEmails: string[] = [];
    let transitionAction = '';
    let tenantName = '';
    const response = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        const tenant = await tx.tenant.findUnique({
          where: { id: safeTenantId },
          select: { id: true, name: true, status: true, createdAt: true, updatedAt: true },
        });
        if (!tenant) throw new NotFoundException('Tenant not found');
        if (tenant.status === request.status) {
          throw new ConflictException(`Tenant is already ${request.status}`);
        }

        // Lifecycle transition matrix. Onboarding states (pending/rejected) are
        // one-way decisions: a rejected tenant cannot re-enter review through
        // this surface, and only pending tenants can be approved or rejected.
        const TRANSITIONS: Record<string, Record<string, string>> = {
          pending: { active: 'approve_tenant_onboarding', rejected: 'reject_tenant_onboarding' },
          active: { suspended: 'suspend_tenant' },
          suspended: { active: 'reinstate_tenant' },
          rejected: {},
        };
        const action = TRANSITIONS[tenant.status]?.[request.status];
        if (!action) {
          throw new ConflictException(
            `Tenant cannot transition from ${tenant.status} to ${request.status}`,
          );
        }

        transitionAction = action;
        tenantName = tenant.name;
        ownerEmails = await resolveOwnerEmails(tx, safeTenantId);

        const updated = await tx.tenant.update({
          where: { id: safeTenantId },
          data: { status: request.status },
          select: { id: true, name: true, status: true, createdAt: true, updatedAt: true },
        });
        const event = await tx.tenantGovernanceEvent.create({
          data: {
            id: generateULID(),
            tenantId: safeTenantId,
            actorAccountId: auth.accountId,
            action,
            previousStatus: tenant.status,
            nextStatus: updated.status,
            reason: request.reason,
            correlationId: requestContext.correlationId,
          },
          select: { id: true, action: true, createdAt: true },
        });

        return AdminTenantStatusUpdateResponseSchema.parse({
          tenant: {
            id: updated.id,
            name: updated.name,
            status: updated.status,
            createdAt: updated.createdAt.toISOString(),
            updatedAt: updated.updatedAt.toISOString(),
          },
          audit: {
            id: event.id,
            action: event.action,
            correlationId: requestContext.correlationId,
            occurredAt: event.createdAt.toISOString(),
          },
        });
      },
    );

    // Notify owners after the transition commits; a mail outage must never
    // roll back governed state. Delivery rows land in notification_events
    // with the same correlation reference as the governance event.
    await this.notifyOwners(
      ownerEmails,
      transitionAction,
      tenantName,
      request.reason,
      requestContext.correlationId,
    );

    return response;
  }

  /**
   * Delivers one lifecycle or verification notification to every owner.
   *
   * @remarks Sends happen after commit; a mail outage never rolls back
   * governed state. Delivery rows share the governance correlation reference.
   */
  private async notifyOwners(
    ownerEmails: string[],
    action: string,
    tenantName: string,
    reason: string,
    correlationId: string,
  ): Promise<void> {
    if (ownerEmails.length === 0) return;
    const merchantBaseUrl = (process.env.MERCHANT_DASHBOARD_URL ?? 'http://localhost:3002').replace(
      /\/+$/,
      '',
    );
    const compose = lifecycleNotification(action, tenantName, reason, merchantBaseUrl);
    await Promise.all(
      ownerEmails.map((to) =>
        this.mailService.send({
          template: 'tenant_lifecycle',
          correlationId,
          message: { to, subject: compose.subject, text: compose.text },
        }),
      ),
    );
  }

  /**
   * Applies one bounded platform governance/compliance flag transition.
   *
   * @param tenantId - Tenant identifier supplied by the authenticated platform route.
   * @param input - Raw JSON mutation body.
   * @param auth - Verified platform authentication context.
   * @param requestContext - Request trust-boundary context containing the correlation ID.
   * @returns The active tenant flags and durable audit reference.
   */
  async updateTenantGovernanceFlag(
    tenantId: string,
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<AdminTenantGovernanceFlagUpdateResponse> {
    const safeTenantId = AdminTenantDetailParamsSchema.parse({ tenantId }).tenantId;
    const request = AdminTenantGovernanceFlagUpdateRequestSchema.parse(input);
    await this.requireTenantActionPermission(auth.accountId);

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const tenant = await tx.tenant.findUnique({
        where: { id: safeTenantId },
        select: { id: true },
      });
      if (!tenant) throw new NotFoundException('Tenant not found');

      const existingFlag = await tx.tenantGovernanceFlag.findUnique({
        where: {
          tenantId_flag: { tenantId: safeTenantId, flag: request.flag },
        },
        select: { tenantId: true },
      });
      if (request.action === 'add' && existingFlag) {
        throw new ConflictException(`Tenant already has the ${request.flag} flag`);
      }
      if (request.action === 'remove' && !existingFlag) {
        throw new ConflictException(`Tenant does not have the ${request.flag} flag`);
      }

      if (request.action === 'add') {
        await tx.tenantGovernanceFlag.create({
          data: {
            tenantId: safeTenantId,
            flag: request.flag,
            note: request.reason,
            createdByAccountId: auth.accountId,
          },
        });
      } else {
        await tx.tenantGovernanceFlag.delete({
          where: {
            tenantId_flag: { tenantId: safeTenantId, flag: request.flag },
          },
        });
      }

      const event = await tx.tenantGovernanceEvent.create({
        data: {
          id: generateULID(),
          tenantId: safeTenantId,
          actorAccountId: auth.accountId,
          action: request.action === 'add' ? 'add_tenant_flag' : 'remove_tenant_flag',
          flag: request.flag,
          previousStatus: request.action === 'add' ? 'absent' : 'present',
          nextStatus: request.action === 'add' ? 'present' : 'absent',
          reason: request.reason,
          correlationId: requestContext.correlationId,
        },
        select: { id: true, action: true, flag: true, createdAt: true },
      });
      const flags = await tx.tenantGovernanceFlag.findMany({
        where: { tenantId: safeTenantId },
        orderBy: [{ createdAt: 'asc' }, { flag: 'asc' }],
        select: { flag: true, note: true, createdAt: true },
      });

      return AdminTenantGovernanceFlagUpdateResponseSchema.parse({
        governance: {
          flags: flags.map((flag) => ({
            code: flag.flag,
            note: flag.note ?? undefined,
            createdAt: flag.createdAt.toISOString(),
          })),
        },
        audit: {
          id: event.id,
          action: event.action,
          flag: event.flag,
          correlationId: requestContext.correlationId,
          occurredAt: event.createdAt.toISOString(),
        },
      });
    });
  }

  /**
   * Returns one platform-safe tenant detail with aggregate-only operational counts.
   *
   * @param tenantId - Tenant identifier supplied by the authenticated platform route.
   * @returns Contract-validated tenant detail, or a not-found exception when absent.
   */
  async getTenantDetail(tenantId: string): Promise<AdminTenantDetailResponse> {
    const safeTenantId = AdminTenantDetailParamsSchema.parse({ tenantId }).tenantId;
    const tenant = await this.prisma.db.tenant.findUnique({
      where: { id: safeTenantId },
      select: {
        id: true,
        name: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        legalName: true,
        businessForm: true,
        tinNumber: true,
        commercialRegistrationNumber: true,
        businessLicenseNumber: true,
        licenseRenewedUntil: true,
        verificationStatus: true,
      },
    });
    if (!tenant) throw new NotFoundException('Tenant not found');

    const [catalogStats, orderCount, paymentCount, accessAndSearchStats, governanceSnapshot] =
      await Promise.all([
        this.collectAggregateGroup(safeTenantId, 'catalog', async (tx) => ({
          products: await tx.product.count({ where: { tenantId: safeTenantId } }),
          publishedProducts: await tx.product.count({
            where: { tenantId: safeTenantId, status: 'published' },
          }),
        })),
        this.collectAggregateGroup(safeTenantId, 'orders', async (tx) =>
          tx.order.count({ where: { tenantId: safeTenantId } }),
        ),
        this.collectAggregateGroup(safeTenantId, 'payments', async (tx) =>
          tx.payment.count({ where: { tenantId: safeTenantId } }),
        ),
        this.collectAggregateGroup(safeTenantId, 'accessAndSearch', async (tx) => ({
          memberships: await tx.tenantMembership.count({ where: { tenantId: safeTenantId } }),
          searchConfigurations: await tx.searchRelevanceConfig.count({
            where: { tenantId: safeTenantId, status: 'active' },
          }),
        })),
        AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
          const tx = txUnknown as Prisma.TransactionClient;
          const [flags, recentEvents] = await Promise.all([
            tx.tenantGovernanceFlag.findMany({
              where: { tenantId: safeTenantId },
              orderBy: [{ createdAt: 'asc' }, { flag: 'asc' }],
              select: { flag: true, note: true, createdAt: true },
            }),
            tx.tenantGovernanceEvent.findMany({
              where: { tenantId: safeTenantId },
              orderBy: { createdAt: 'desc' },
              take: 5,
              select: {
                id: true,
                action: true,
                flag: true,
                reason: true,
                correlationId: true,
                createdAt: true,
              },
            }),
          ]);
          return { flags, recentEvents };
        }),
      ]);

    return AdminTenantDetailResponseSchema.parse({
      tenant: {
        id: tenant.id,
        name: tenant.name,
        status: tenant.status,
        createdAt: tenant.createdAt.toISOString(),
        updatedAt: tenant.updatedAt.toISOString(),
      },
      compliance: {
        legalName: tenant.legalName ?? null,
        businessForm: tenant.businessForm ?? null,
        tinNumber: tenant.tinNumber ?? null,
        commercialRegistrationNumber: tenant.commercialRegistrationNumber ?? null,
        businessLicenseNumber: tenant.businessLicenseNumber ?? null,
        licenseRenewedUntil: tenant.licenseRenewedUntil
          ? tenant.licenseRenewedUntil.toISOString().slice(0, 10)
          : null,
        verificationStatus: tenant.verificationStatus,
      },
      governance: {
        flags: governanceSnapshot.flags.map((flag) => ({
          code: flag.flag,
          note: flag.note ?? undefined,
          createdAt: flag.createdAt.toISOString(),
        })),
        recentEvents: governanceSnapshot.recentEvents.map((event) => ({
          id: event.id,
          action: event.action,
          flag: event.flag ?? undefined,
          reason: event.reason,
          correlationId: event.correlationId,
          occurredAt: event.createdAt.toISOString(),
        })),
      },
      stats: {
        products: catalogStats?.products ?? null,
        publishedProducts: catalogStats?.publishedProducts ?? null,
        orders: orderCount,
        payments: paymentCount,
        memberships: accessAndSearchStats?.memberships ?? null,
        searchConfigurations: accessAndSearchStats?.searchConfigurations ?? null,
      },
    });
  }

  /**
   * Enforces the durable platform permission required for tenant lifecycle changes.
   *
   * @param accountId - Verified platform account identifier from the JWT auth context.
   */
  /**
   * Applies one platform licensing-verification decision for a tenant.
   *
   * @remarks Verification is strictly platform-governed: tenants declare
   * compliance data, platform reviewers decide. Every decision writes a
   * tenant governance event in the same transaction.
   */
  async updateTenantVerification(
    tenantId: string,
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<AdminTenantVerificationUpdateResponse> {
    const safeTenantId = AdminTenantDetailParamsSchema.parse({ tenantId }).tenantId;
    const request = AdminTenantVerificationUpdateRequestSchema.parse(input);
    await this.requireTenantActionPermission(auth.accountId);

    const actionMap = {
      verified: 'verify_tenant_license',
      rejected: 'reject_tenant_license',
      pending_review: 'pend_tenant_license',
    } as const;

    let ownerEmails: string[] = [];
    let tenantName = '';
    const response = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        const tenant = await tx.tenant.findUnique({
          where: { id: safeTenantId },
          select: { id: true, name: true, verificationStatus: true },
        });
        if (!tenant) throw new NotFoundException('Tenant not found');
        tenantName = tenant.name;
        if (tenant.verificationStatus === request.status) {
          throw new ConflictException(`Tenant verification is already ${request.status}`);
        }

        ownerEmails = await resolveOwnerEmails(tx, safeTenantId);
        await tx.tenant.update({
          where: { id: safeTenantId },
          data: { verificationStatus: request.status },
        });
        const event = await tx.tenantGovernanceEvent.create({
          data: {
            id: generateULID(),
            tenantId: safeTenantId,
            actorAccountId: auth.accountId,
            action: actionMap[request.status as keyof typeof actionMap],
            previousStatus: tenant.verificationStatus,
            nextStatus: request.status,
            reason: request.reason,
            correlationId: requestContext.correlationId,
          },
          select: { id: true, action: true, createdAt: true },
        });

        return AdminTenantVerificationUpdateResponseSchema.parse({
          tenantId: safeTenantId,
          verificationStatus: request.status,
          audit: {
            id: event.id,
            action: event.action,
            correlationId: requestContext.correlationId,
            occurredAt: event.createdAt.toISOString(),
          },
        });
      },
    );

    await this.notifyOwners(
      ownerEmails,
      actionMap[request.status as keyof typeof actionMap],
      tenantName,
      request.reason,
      requestContext.correlationId,
    );

    return response;
  }

  /**
   * Lists compliance document metadata for platform licensing review.
   *
   * @param tenantId - Tenant identifier supplied by the platform route.
   * @returns Contract-shaped document metadata rows, newest first.
   */
  async listTenantComplianceDocuments(tenantId: string, accountId: string) {
    const safeTenantId = AdminTenantDetailParamsSchema.parse({ tenantId }).tenantId;
    await this.requireTenantReadPermission(accountId);
    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const rows = await tx.tenantComplianceDocument.findMany({
        where: { tenantId: safeTenantId, deletedAt: null },
        orderBy: [{ createdAt: 'desc' }],
      });
      return {
        documents: rows.map((row) => ({
          id: row.id,
          documentType: row.documentType,
          status: row.status,
          fileName: row.fileName,
          contentType: row.contentType,
          byteSize: Number(row.byteSize),
          createdAt: row.createdAt.toISOString(),
        })),
      };
    });
  }

  /**
   * Resolves one active compliance document for platform inline review.
   *
   * @param tenantId - Tenant identifier supplied by the platform route.
   * @param documentId - Document identifier supplied by the platform route.
   * @returns The document row needed to stream content, or null when absent.
   */
  async getTenantComplianceDocumentForReview(
    tenantId: string,
    documentId: string,
    accountId: string,
  ) {
    const safeTenantId = AdminTenantDetailParamsSchema.parse({ tenantId }).tenantId;
    await this.requireTenantReadPermission(accountId);
    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      return await tx.tenantComplianceDocument.findFirst({
        where: { id: documentId, tenantId: safeTenantId, deletedAt: null, status: 'active' },
      });
    });
  }

  private async requireTenantReadPermission(accountId: string): Promise<void> {
    const grant = await this.prisma.db.accountRole.findFirst({
      where: {
        accountId,
        role: {
          scopeCode: 'platform',
          rolePermissions: {
            some: {
              permission: { code: 'view:tenants', scopeCode: 'platform' },
            },
          },
        },
      },
      select: { id: true },
    });
    if (!grant) {
      throw new ForbiddenException('The view:tenants permission is required');
    }
  }

  private async requireTenantActionPermission(accountId: string): Promise<void> {
    const grant = await this.prisma.db.accountRole.findFirst({
      where: {
        accountId,
        role: {
          scopeCode: 'platform',
          rolePermissions: {
            some: {
              permission: { code: 'act:tenants', scopeCode: 'platform' },
            },
          },
        },
      },
      select: { id: true },
    });
    if (!grant) {
      throw new ForbiddenException('The act:tenants permission is required');
    }
  }
}

/**
 * Resolves the active owner recipients for tenant-facing notifications.
 *
 * @remarks Runs inside the governance transaction so recipient resolution
 * and the decision itself observe one consistent state.
 */
async function resolveOwnerEmails(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<string[]> {
  const ownerAssignments = await tx.accountRole.findMany({
    where: {
      roleCode: 'tenant_owner',
      account: { tenantId, scopeCode: 'tenant', accountStatusCode: 'active' },
    },
    select: { account: { select: { identity: { select: { email: true } } } } },
  });
  return ownerAssignments.map((row) => row.account.identity.email);
}

/**
 * Composes the merchant-facing lifecycle notification copy.
 *
 * @remarks The platform-recorded reason is shared with the merchant because
 * it is the only explanation they receive for an adverse decision.
 */
function lifecycleNotification(
  action: string,
  tenantName: string,
  reason: string,
  merchantBaseUrl: string,
): { subject: string; text: string } {
  const signInLine = `Sign in to your merchant dashboard: ${merchantBaseUrl}`;
  switch (action) {
    case 'approve_tenant_onboarding':
      return {
        subject: `Your store ${tenantName} is approved and ready to sell`,
        text: [
          `Good news: the platform approved the onboarding registration for ${tenantName}.`,
          '',
          'Your store is now active. Catalog, inventory, order, and fulfillment operations are unlocked.',
          '',
          signInLine,
        ].join('\n'),
      };
    case 'reject_tenant_onboarding':
      return {
        subject: `Your store registration for ${tenantName} was not approved`,
        text: [
          `The platform reviewed the onboarding registration for ${tenantName} and did not approve it.`,
          '',
          `Reason: ${reason}`,
          '',
          'Selling operations are unavailable for this registration. Contact the platform if you believe this decision is incorrect.',
        ].join('\n'),
      };
    case 'suspend_tenant':
      return {
        subject: `Your store ${tenantName} has been suspended`,
        text: [
          `The platform suspended selling operations for ${tenantName}.`,
          '',
          `Reason: ${reason}`,
          '',
          'Your catalog is hidden from customers and selling operations are unavailable until the store is reinstated. Contact the platform for resolution.',
        ].join('\n'),
      };
    case 'verify_tenant_license':
      return {
        subject: `Licensing verification approved for ${tenantName}`,
        text: [
          `The platform verified the licensing profile for ${tenantName}.`,
          '',
          'Customers now see the verified merchant badge on your storefront profile.',
          '',
          signInLine,
        ].join('\n'),
      };
    case 'reject_tenant_license':
      return {
        subject: `Licensing verification was not approved for ${tenantName}`,
        text: [
          `The platform reviewed the licensing profile for ${tenantName} and did not approve verification.`,
          '',
          `Reason: ${reason}`,
          '',
          'Review your compliance details and license documents in settings, correct the issue, and the platform can review again.',
          '',
          signInLine,
        ].join('\n'),
      };
    case 'pend_tenant_license':
      return {
        subject: `Licensing verification for ${tenantName} is under review`,
        text: [
          `The platform placed the licensing profile for ${tenantName} into review.`,
          '',
          'No action is needed unless the platform contacts you. You can keep your compliance details and license documents current in settings.',
          '',
          signInLine,
        ].join('\n'),
      };
    default:
      return {
        subject: `Your store ${tenantName} is active again`,
        text: [
          `The platform reinstated ${tenantName}.`,
          '',
          'Selling operations are available again.',
          '',
          signInLine,
        ].join('\n'),
      };
  }
}
