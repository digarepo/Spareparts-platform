import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { Prisma, type StaffProfile } from '@prisma/client';

import {
  generateULID,
  type RequestContext,
  TenantStaffInviteRequestSchema,
  TenantStaffInviteResponseSchema,
  TenantStaffListQuerySchema,
  TenantStaffDetailResponseSchema,
  TenantStaffListResponseSchema,
  TenantStaffMutationResponseSchema,
  TenantStaffRoleMutationRequestSchema,
  TenantStaffStatusMutationRequestSchema,
  type TenantStaffDetailResponse,
  type TenantStaffInviteResponse,
  type TenantStaffListResponse,
  type TenantStaffMutationResponse,
} from '@spareparts/contracts';

import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';
import { PrismaService } from '../../prisma/prisma.service';
import { MailService } from '../../mail/mail.service';

/**
 * Tenant staff governance service.
 *
 * @remarks
 * - **Scope:** tenant. Every operation executes inside exactly one tenant
 *   boundary. Tenant callers act within their own tenant (forced from the
 *   verified auth context); the only cross-tenant path is the platform
 *   owner bootstrap, which requires the platform `act:tenants` permission.
 * - **Industry alignment:** predefined job-function roles (Shopify,
 *   Flipkart), email invitation with invitee-chosen credentials (Amazon,
 *   Shopify), and a protected owner identity: the tenant's last active
 *   owner can neither be disabled nor lose the owner role, so a tenant can
 *   never lock itself out of staff governance.
 * - **Invariants:** deny-by-default permissions via `PermissionsGuard` at
 *   the controller; this service additionally enforces the tenant boundary
 *   and the owner invariant on every mutation.
 */

const OWNER_ROLE = 'tenant_owner';

function joinStaffName(
  profile: Pick<StaffProfile, 'firstName' | 'middleName' | 'lastName'> | null,
): string | null {
  if (!profile) return null;
  const parts = [profile.firstName, profile.middleName, profile.lastName].filter(
    (part): part is string => typeof part === 'string' && part.trim().length > 0,
  );
  return parts.length ? parts.join(' ') : null;
}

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

@Injectable()
export class TenantStaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
  ) {}

  /**
   * Resolves the tenant boundary for staff operations.
   *
   * @remarks Tenant callers are bound to their own tenant. Platform callers
   * may bootstrap any tenant (owner invitation at provisioning time) but
   * must hold the platform `act:tenants` permission and name the tenant
   * explicitly.
   */
  private async resolveTenantBoundary(
    auth: AuthContext,
    requestedTenantId?: string,
  ): Promise<string> {
    if (auth.scope === 'tenant') {
      if (!auth.tenantId) {
        throw new ForbiddenException('Tenant context is required');
      }
      return auth.tenantId;
    }

    if (auth.scope === 'platform') {
      if (!requestedTenantId) {
        throw new BadRequestException('tenantId is required for platform-provisioned invites');
      }
      const grant = await this.prisma.db.accountRole.findFirst({
        where: {
          accountId: auth.accountId,
          role: {
            scopeCode: 'platform',
            rolePermissions: {
              some: { permission: { code: 'act:tenants', scopeCode: 'platform' } },
            },
          },
        },
        select: { id: true },
      });
      if (!grant) {
        throw new ForbiddenException('The act:tenants permission is required');
      }
      return requestedTenantId;
    }

    throw new ForbiddenException('Staff governance requires a tenant or platform scope');
  }

  /**
   * Lists tenant staff accounts within the caller's tenant boundary.
   */
  async listStaff(input: unknown, auth: AuthContext): Promise<TenantStaffListResponse> {
    const query = TenantStaffListQuerySchema.parse(normalizeQueryInput(input));
    const tenantId = await this.resolveTenantBoundary(auth);

    const where: Prisma.AccountWhereInput = {
      scopeCode: 'tenant',
      tenantId,
    };
    if (query.q) {
      where.OR = [
        { id: { contains: query.q, mode: 'insensitive' } },
        { identity: { email: { contains: query.q, mode: 'insensitive' } } },
      ];
    }
    if (query.status) where.accountStatusCode = query.status;
    if (query.role) {
      where.accountRoles = { some: { roleCode: query.role, role: { scopeCode: 'tenant' } } };
    }

    // Rows, total, and enrichment read inside one RLS transaction so the
    // pagination total and the page contents come from a single consistent
    // snapshot under the caller's actor context.
    const { rows, total, roleOptions, lastLoginGroups } =
      await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        // Sequential within the transaction: interactive transactions ride
        // one connection, and concurrent dispatch trips the pg driver's
        // single-query-at-a-time contract.
        const txRows = await tx.account.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: (query.page - 1) * query.page_size,
          take: query.page_size,
          select: {
            id: true,
            accountStatusCode: true,
            createdAt: true,
            identity: { select: { email: true } },
            staffProfile: { select: { firstName: true, middleName: true, lastName: true } },
            accountRoles: {
              orderBy: [{ assignedAt: 'asc' }],
              select: { role: { select: { code: true, name: true } } },
            },
          },
        });
        const txTotal = await tx.account.count({ where });
        const txRoleOptions = await tx.role.findMany({
          where: { scopeCode: 'tenant' },
          orderBy: [{ name: 'asc' }, { code: 'asc' }],
          select: { code: true, name: true },
        });
        const txAccountIds = txRows.map((row) => row.id);
        const txLastLoginGroups = txAccountIds.length
          ? await tx.authEvent.groupBy({
              by: ['accountId'],
              where: {
                accountId: { in: txAccountIds },
                eventType: 'login_success',
                scope: 'tenant',
                success: true,
              },
              _max: { timestamp: true },
            })
          : [];
        return {
          rows: txRows,
          total: txTotal,
          roleOptions: txRoleOptions,
          lastLoginGroups: txLastLoginGroups,
        };
      });

    const lastLoginByAccountId = new Map(
      lastLoginGroups.map((group) => [group.accountId, group._max.timestamp ?? null]),
    );

    return TenantStaffListResponseSchema.parse({
      staff: rows.map((account) => ({
        id: account.id,
        email: account.identity.email,
        displayName: joinStaffName(account.staffProfile),
        roles: account.accountRoles
          .map((assignment) => ({ code: assignment.role.code, name: assignment.role.name }))
          .sort((left, right) => left.name.localeCompare(right.name)),
        status: account.accountStatusCode,
        createdAt: account.createdAt.toISOString(),
        lastLoginAt: lastLoginByAccountId.get(account.id)?.toISOString() ?? null,
      })),
      pagination: {
        page: query.page,
        pageSize: query.page_size,
        total,
        totalPages: Math.ceil(total / query.page_size),
      },
      filters: {
        roles: roleOptions,
        statuses: ['active', 'suspended', 'closed'],
      },
    });
  }

  /**
   * Reads one tenant staff account with the roles available for assignment.
   *
   * @remarks The detail is projected identically to the directory rows so
   * list and detail never disagree; unknown or cross-tenant ids fail closed
   * as not found rather than revealing existence.
   */
  async getStaffDetail(staffId: string, auth: AuthContext): Promise<TenantStaffDetailResponse> {
    const tenantId = await this.resolveTenantBoundary(auth);

    const account = await this.prisma.db.account.findFirst({
      where: { id: staffId, scopeCode: 'tenant', tenantId },
      select: {
        id: true,
        accountStatusCode: true,
        createdAt: true,
        identity: { select: { email: true } },
        staffProfile: { select: { firstName: true, middleName: true, lastName: true } },
        accountRoles: {
          orderBy: { assignedAt: 'asc' },
          select: { role: { select: { code: true, name: true } } },
        },
      },
    });
    if (!account) {
      throw new NotFoundException('Staff member not found');
    }

    const [lastLogin, availableRoles] = await Promise.all([
      this.prisma.db.authEvent.findFirst({
        where: {
          accountId: account.id,
          eventType: 'login_success',
          scope: 'tenant',
          success: true,
        },
        orderBy: { timestamp: 'desc' },
        select: { timestamp: true },
      }),
      this.prisma.db.role.findMany({
        where: { scopeCode: 'tenant' },
        orderBy: [{ name: 'asc' }, { code: 'asc' }],
        select: { code: true, name: true },
      }),
    ]);

    return TenantStaffDetailResponseSchema.parse({
      staff: {
        id: account.id,
        email: account.identity.email,
        displayName: joinStaffName(account.staffProfile),
        roles: account.accountRoles
          .map((assignment) => ({ code: assignment.role.code, name: assignment.role.name }))
          .sort((left, right) => left.name.localeCompare(right.name)),
        status: account.accountStatusCode,
        createdAt: account.createdAt.toISOString(),
        lastLoginAt: lastLogin?.timestamp.toISOString() ?? null,
      },
      availableRoles,
    });
  }

  /**
   * Invites a tenant staff member, or bootstraps the first owner when called
   * by platform operations during tenant provisioning.
   *
   * @remarks Mirrors the platform invitation flow: no credential is created,
   * the bearer token is returned once, and delivery failure never rolls the
   * account back. The acceptance endpoint is scope-agnostic; only the link's
   * host differs (merchant dashboard rather than platform admin).
   */
  async inviteStaff(
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<TenantStaffInviteResponse> {
    const request = TenantStaffInviteRequestSchema.parse(input);
    const tenantId = await this.resolveTenantBoundary(
      auth,
      auth.scope === 'platform' ? request.tenantId : undefined,
    );

    // Tenant callers must hold act:staff; the route is exempt from
    // @RequiresPermission because platform bootstrap callers are gated on
    // act:tenants instead (checked inside resolveTenantBoundary).
    if (auth.scope === 'tenant') {
      const grant = await this.prisma.db.accountRole.findFirst({
        where: {
          accountId: auth.accountId,
          role: {
            scopeCode: 'tenant',
            rolePermissions: {
              some: { permission: { code: 'act:staff', scopeCode: 'tenant' } },
            },
          },
        },
        select: { id: true },
      });
      if (!grant) {
        throw new ForbiddenException('The act:staff permission is required');
      }
    }

    const inviteToken = randomBytes(32).toString('base64url');
    const inviteTokenHash = createHash('sha256').update(inviteToken).digest('hex');
    const inviteExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const created = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;

        const tenant = await tx.tenant.findUnique({
          where: { id: tenantId },
          select: { id: true },
        });
        if (!tenant) {
          throw new NotFoundException('Tenant not found');
        }

        const roles = await tx.role.findMany({
          where: { code: { in: request.roleCodes }, scopeCode: 'tenant' },
          select: { code: true, name: true },
        });
        if (roles.length !== new Set(request.roleCodes).size) {
          throw new BadRequestException('roleCodes must reference tenant roles');
        }

        const registered = await tx.identity.findUnique({
          where: { email: request.email },
          select: { id: true },
        });
        if (registered) {
          throw new ConflictException(
            'This email is already registered. Check the staff directory or use a different address.',
          );
        }

        const identity = await tx.identity.create({
          data: { id: generateULID(), email: request.email },
          select: { id: true, createdAt: true },
        });
        const account = await tx.account.create({
          data: {
            id: generateULID(),
            identityId: identity.id,
            scopeCode: 'tenant',
            tenantId,
            accountStatusCode: 'active',
          },
          select: { id: true, accountStatusCode: true, createdAt: true },
        });
        await tx.staffInvitationToken.create({
          data: {
            id: generateULID(),
            tokenHash: inviteTokenHash,
            identityId: identity.id,
            accountId: account.id,
            expiresAt: inviteExpiresAt,
            createdByAccountId: auth.accountId,
          },
        });
        await tx.accountRole.createMany({
          data: roles.map((role) => ({
            id: generateULID(),
            accountId: account.id,
            roleCode: role.code,
            assignedBy: auth.accountId,
            reason: request.reason,
          })),
        });
        const event = await tx.staffGovernanceEvent.create({
          data: {
            id: generateULID(),
            accountId: account.id,
            actorAccountId: auth.accountId,
            action: 'invite_staff_account',
            reason: request.reason,
            correlationId: requestContext.correlationId,
          },
          select: { id: true, action: true, createdAt: true },
        });

        return {
          staff: {
            id: account.id,
            email: request.email,
            displayName: null,
            roles: roles.map((role) => ({ code: role.code, name: role.name })),
            status: account.accountStatusCode,
            createdAt: account.createdAt.toISOString(),
            lastLoginAt: null,
          },
          inviteToken,
          inviteExpiresAt: inviteExpiresAt.toISOString(),
          audit: {
            id: event.id,
            action: event.action,
            correlationId: requestContext.correlationId,
            occurredAt: event.createdAt.toISOString(),
          },
        };
      },
    );

    const merchantBaseUrl = (process.env.MERCHANT_DASHBOARD_URL ?? 'http://localhost:3002').replace(
      /\/+$/,
      '',
    );
    const acceptUrl = `${merchantBaseUrl}/invite/accept?token=${encodeURIComponent(inviteToken)}`;
    const delivery = await this.mailService.send({
      template: 'staff_invite',
      correlationId: requestContext.correlationId,
      message: {
        to: request.email,
        subject: 'You have been invited to your store on Spareparts',
        text: [
          'You have been invited to join a store team on Spareparts.',
          '',
          `Open this link to set your password and activate your account: ${acceptUrl}`,
          '',
          'The link works once and expires in 7 days. If you did not expect this invitation, ignore this message.',
        ].join('\n'),
      },
    });

    return TenantStaffInviteResponseSchema.parse({
      ...created,
      inviteEmailQueued: delivery.status === 'queued',
    });
  }

  /**
   * Assigns one tenant role to a staff account inside the caller's tenant.
   */
  async assignRole(
    staffId: string,
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<TenantStaffMutationResponse> {
    const request = TenantStaffRoleMutationRequestSchema.parse(input);
    return this.mutateRole(
      staffId,
      request.roleCode,
      'assign',
      request.reason,
      auth,
      requestContext,
    );
  }

  /**
   * Revokes one tenant role from a staff account, enforcing the owner invariant.
   */
  async revokeRole(
    staffId: string,
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<TenantStaffMutationResponse> {
    const request = TenantStaffRoleMutationRequestSchema.parse(input);
    return this.mutateRole(
      staffId,
      request.roleCode,
      'revoke',
      request.reason,
      auth,
      requestContext,
    );
  }

  private async mutateRole(
    staffId: string,
    roleCode: string,
    direction: 'assign' | 'revoke',
    reason: string,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<TenantStaffMutationResponse> {
    const tenantId = await this.resolveTenantBoundary(auth);

    const result = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;

        const account = await tx.account.findFirst({
          where: { id: staffId, scopeCode: 'tenant', tenantId },
          select: {
            id: true,
            accountStatusCode: true,
            createdAt: true,
            identity: { select: { email: true } },
            staffProfile: { select: { firstName: true, middleName: true, lastName: true } },
            accountRoles: { select: { role: { select: { code: true, name: true } } } },
          },
        });
        if (!account) {
          throw new NotFoundException('Staff account not found in this tenant');
        }

        const role = await tx.role.findFirst({
          where: { code: roleCode, scopeCode: 'tenant' },
          select: { code: true, name: true },
        });
        if (!role) {
          throw new BadRequestException('roleCode must reference a tenant role');
        }

        if (direction === 'assign') {
          const existing = await tx.accountRole.findFirst({
            where: { accountId: account.id, roleCode },
            select: { id: true },
          });
          if (existing) {
            throw new ConflictException('The account already holds this role');
          }
          await tx.accountRole.create({
            data: {
              id: generateULID(),
              accountId: account.id,
              roleCode,
              assignedBy: auth.accountId,
              reason,
            },
          });
        } else {
          if (roleCode === OWNER_ROLE) {
            const owners = await tx.account.count({
              where: {
                tenantId,
                scopeCode: 'tenant',
                accountStatusCode: 'active',
                accountRoles: { some: { roleCode: OWNER_ROLE } },
              },
            });
            const isOwner = account.accountRoles.some(
              (assignment) => assignment.role.code === OWNER_ROLE,
            );
            if (isOwner && owners <= 1) {
              throw new ConflictException(
                'The last active owner cannot lose the owner role. Assign another owner first.',
              );
            }
          }
          const removed = await tx.accountRole.deleteMany({
            where: { accountId: account.id, roleCode },
          });
          if (removed.count === 0) {
            throw new NotFoundException('The account does not hold this role');
          }
        }

        const event = await tx.staffGovernanceEvent.create({
          data: {
            id: generateULID(),
            accountId: account.id,
            actorAccountId: auth.accountId,
            action: direction === 'assign' ? 'assign_staff_role' : 'revoke_staff_role',
            reason,
            correlationId: requestContext.correlationId,
          },
          select: { id: true, action: true, createdAt: true },
        });

        const refreshed = await tx.account.findUniqueOrThrow({
          where: { id: account.id },
          select: {
            id: true,
            accountStatusCode: true,
            createdAt: true,
            identity: { select: { email: true } },
            staffProfile: { select: { firstName: true, middleName: true, lastName: true } },
            accountRoles: { select: { role: { select: { code: true, name: true } } } },
          },
        });

        return {
          staff: {
            id: refreshed.id,
            email: refreshed.identity.email,
            displayName: joinStaffName(refreshed.staffProfile),
            roles: refreshed.accountRoles.map((assignment) => ({
              code: assignment.role.code,
              name: assignment.role.name,
            })),
            status: refreshed.accountStatusCode,
            createdAt: refreshed.createdAt.toISOString(),
            lastLoginAt: null,
          },
          audit: {
            id: event.id,
            action: event.action,
            correlationId: requestContext.correlationId,
            occurredAt: event.createdAt.toISOString(),
          },
        };
      },
    );

    return TenantStaffMutationResponseSchema.parse(result);
  }

  /**
   * Disables a tenant staff account, enforcing the owner invariant.
   */
  async disableStaff(
    staffId: string,
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<TenantStaffMutationResponse> {
    return this.mutateStatus(staffId, 'suspended', input, auth, requestContext);
  }

  /**
   * Reactivates a suspended tenant staff account.
   */
  async reactivateStaff(
    staffId: string,
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<TenantStaffMutationResponse> {
    return this.mutateStatus(staffId, 'active', input, auth, requestContext);
  }

  private async mutateStatus(
    staffId: string,
    targetStatus: 'active' | 'suspended',
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<TenantStaffMutationResponse> {
    const request = TenantStaffStatusMutationRequestSchema.parse(input);
    const tenantId = await this.resolveTenantBoundary(auth);

    const result = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;

        const account = await tx.account.findFirst({
          where: { id: staffId, scopeCode: 'tenant', tenantId },
          select: {
            id: true,
            accountStatusCode: true,
            accountRoles: { select: { role: { select: { code: true } } } },
          },
        });
        if (!account) {
          throw new NotFoundException('Staff account not found in this tenant');
        }
        if (account.accountStatusCode === targetStatus) {
          throw new ConflictException(`The account is already ${targetStatus}`);
        }

        if (targetStatus === 'suspended') {
          const isOwner = account.accountRoles.some(
            (assignment) => assignment.role.code === OWNER_ROLE,
          );
          if (isOwner) {
            const owners = await tx.account.count({
              where: {
                tenantId,
                scopeCode: 'tenant',
                accountStatusCode: 'active',
                accountRoles: { some: { roleCode: OWNER_ROLE } },
              },
            });
            if (owners <= 1) {
              throw new ConflictException(
                'The last active owner cannot be disabled. Assign another owner first.',
              );
            }
          }
        }

        await tx.account.update({
          where: { id: account.id },
          data: { accountStatusCode: targetStatus },
        });

        const event = await tx.staffGovernanceEvent.create({
          data: {
            id: generateULID(),
            accountId: account.id,
            actorAccountId: auth.accountId,
            action:
              targetStatus === 'suspended' ? 'disable_staff_account' : 'reactivate_staff_account',
            reason: request.reason,
            correlationId: requestContext.correlationId,
          },
          select: { id: true, action: true, createdAt: true },
        });

        const refreshed = await tx.account.findUniqueOrThrow({
          where: { id: account.id },
          select: {
            id: true,
            accountStatusCode: true,
            createdAt: true,
            identity: { select: { email: true } },
            staffProfile: { select: { firstName: true, middleName: true, lastName: true } },
            accountRoles: { select: { role: { select: { code: true, name: true } } } },
          },
        });

        return {
          staff: {
            id: refreshed.id,
            email: refreshed.identity.email,
            displayName: joinStaffName(refreshed.staffProfile),
            roles: refreshed.accountRoles.map((assignment) => ({
              code: assignment.role.code,
              name: assignment.role.name,
            })),
            status: refreshed.accountStatusCode,
            createdAt: refreshed.createdAt.toISOString(),
            lastLoginAt: null,
          },
          audit: {
            id: event.id,
            action: event.action,
            correlationId: requestContext.correlationId,
            occurredAt: event.createdAt.toISOString(),
          },
        };
      },
    );

    return TenantStaffMutationResponseSchema.parse(result);
  }
}
