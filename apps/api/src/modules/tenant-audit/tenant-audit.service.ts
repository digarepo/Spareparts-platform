import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import {
  TenantAuditDetailSchema,
  TenantAuditListQuerySchema,
  TenantAuditListResponseSchema,
  TenantAuditSourceSchema,
  type TenantAuditDetail,
  type TenantAuditListResponse,
  type TenantAuditSource,
} from '@spareparts/contracts';

import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';
import { PrismaService } from '../../prisma/prisma.service';

interface FeedRow {
  source: string;
  ref_id: string;
  occurred_at: Date;
  actor: string | null;
  actor_type: string;
  action: string;
  outcome: string;
  reason: string | null;
  failure_reason: string | null;
  correlation_id: string;
  entity_type: string;
  entity_id: string | null;
}

/**
 * Read-only tenant audit explorer over the append-only tenant-scoped sources.
 *
 * @remarks
 * - **Scope:** exactly one tenant boundary. Every source branch additionally
 *   filters by the caller's tenant id explicitly, so isolation never depends
 *   on row-level security alone.
 * - **Truthfulness:** rows are normalized reads of the durable audit tables.
 *   Sources that only record successful mutations truthfully report
 *   `success`; sources with intent-versus-outcome evidence (order
 *   transitions) surface failures as recorded.
 * - **Privacy:** no customer identity, raw provider payloads, or
 *   platform-internal data appears on this surface.
 */
@Injectable()
export class TenantAuditService {
  constructor(private readonly prisma: PrismaService) {}

  private requireTenantId(auth: AuthContext): string {
    if (!auth.tenantId) {
      throw new ForbiddenException('A tenant scope is required for tenant audit visibility');
    }
    return auth.tenantId;
  }


  /**
   * Resolves human actor identity for audit rows within the tenant boundary.
   *
   * @remarks
   * Merchants investigate by person, not by account identifier. The display
   * name comes from the staff profile when present and falls back to the
   * authorized sign-in email, exactly like the staff directory. Accounts that
   * no longer resolve stay null and the presentation says so honestly.
   */
  private async resolveActorDisplay(
    accountIds: string[],
    tenantId: string,
  ): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (accountIds.length === 0) return result;
    const accounts = await this.prisma.db.account.findMany({
      where: { id: { in: accountIds }, tenantId },
      select: {
        id: true,
        identity: { select: { email: true } },
        staffProfile: { select: { firstName: true, middleName: true, lastName: true } },
      },
    });
    for (const account of accounts) {
      const parts = [
        account.staffProfile?.firstName,
        account.staffProfile?.middleName,
        account.staffProfile?.lastName,
      ].filter((part): part is string => typeof part === 'string' && part.trim().length > 0);
      result.set(account.id, parts.length ? parts.join(' ') : account.identity.email);
    }
    return result;
  }

  /** Lists the normalized tenant audit feed with bounded offset pagination. */
  async listEvents(input: unknown, auth: AuthContext): Promise<TenantAuditListResponse> {
    const tenantId = this.requireTenantId(auth);
    const query = TenantAuditListQuerySchema.parse(normalizeQueryInput(input));

    const conditions: Prisma.Sql[] = [Prisma.sql`e.tenant_id = ${tenantId}`];
    if (query.from) conditions.push(Prisma.sql`e.occurred_at >= ${new Date(query.from)}`);
    if (query.to) conditions.push(Prisma.sql`e.occurred_at <= ${new Date(query.to)}`);
    if (query.actor) conditions.push(Prisma.sql`e.actor = ${query.actor}`);
    if (query.outcome) conditions.push(Prisma.sql`e.outcome = ${query.outcome}`);
    if (query.correlationId) conditions.push(Prisma.sql`e.correlation_id = ${query.correlationId}`);
    if (query.source) conditions.push(Prisma.sql`e.source = ${query.source}`);
    const where = Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;

    // $queryRaw bypasses per-operation RLS context; the feed must run inside an
    // RLS-scoped transaction or FORCE-RLS source tables silently return zero rows.
    const { rows, total } = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        const union = auditUnion(tenantId);
        const rows = await tx.$queryRaw<FeedRow[]>`
        SELECT * FROM (${union}) e
        ${where}
        ORDER BY e.occurred_at DESC, e.ref_id DESC
        LIMIT ${query.limit} OFFSET ${(query.page - 1) * query.limit}
      `;
        const countRows = await tx.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::bigint AS count FROM (${union}) e
        ${where}
      `;
        return { rows, total: Number(countRows[0]?.count ?? 0) };
      },
    );

    const actorIds = [...new Set(rows.map((row) => row.actor).filter((v): v is string => !!v))];
    const actorDisplay = await this.resolveActorDisplay(actorIds, tenantId);
    return TenantAuditListResponseSchema.parse({
      events: rows.map((row) => ({
        ref: `${row.source}:${row.ref_id}`,
        source: row.source,
        action: row.action,
        outcome: row.outcome,
        actorAccountId: row.actor,
        actorType: row.actor_type,
        actorDisplay:
          row.actor && row.actor !== 'system'
            ? (actorDisplay.get(row.actor) ?? null)
            : 'System',
        reason: row.reason,
        failureReason: row.failure_reason,
        correlationId: row.correlation_id,
        entityType: row.entity_type,
        entityId: row.entity_id,
        createdAt: row.occurred_at.toISOString(),
      })),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    });
  }

  /** Resolves one audit event detail by its `<source>:<id>` reference. */
  async getEvent(eventRef: string, auth: AuthContext): Promise<TenantAuditDetail> {
    const tenantId = this.requireTenantId(auth);
    const separator = eventRef.indexOf(':');
    if (separator <= 0) {
      throw new BadRequestException('Event references use the <source>:<id> form');
    }
    const sourceParsed = TenantAuditSourceSchema.safeParse(eventRef.slice(0, separator));
    if (!sourceParsed.success) {
      throw new NotFoundException('Audit event not found');
    }
    const id = eventRef.slice(separator + 1);
    if (!id) {
      throw new BadRequestException('Event references use the <source>:<id> form');
    }
    const detail = await this.fetchDetail(sourceParsed.data, id, tenantId);
    if (!detail) {
      throw new NotFoundException('Audit event not found');
    }
    const actorDisplay =
      detail.actorAccountId && detail.actorAccountId !== 'system'
        ? ((await this.resolveActorDisplay([detail.actorAccountId], tenantId)).get(
            detail.actorAccountId,
          ) ?? null)
        : 'System';
    return TenantAuditDetailSchema.parse({ ...detail, actorDisplay });
  }

  /**
   * Resolves the evidence payload for PDF export, including the tenant display
   * name for the document header. Reuses the same detail authority as the JSON
   * endpoint so the exported record cannot diverge from what the UI shows.
   */
  async getEventForExport(
    eventRef: string,
    auth: AuthContext,
  ): Promise<{ detail: TenantAuditDetail; tenantName: string }> {
    const detail = await this.getEvent(eventRef, auth);
    const tenantId = this.requireTenantId(auth);
    const tenant = await this.prisma.db.tenant.findFirst({
      where: { id: tenantId },
      select: { name: true },
    });
    return { detail, tenantName: tenant?.name ?? 'Merchant store' };
  }

  private async fetchDetail(
    source: TenantAuditSource,
    id: string,
    tenantId: string,
  ): Promise<TenantAuditDetail | null> {
    switch (source) {
      case 'catalog': {
        const row = await this.prisma.db.catalogMutationAudit.findFirst({
          where: { id, tenantId },
        });
        if (!row) return null;
        return TenantAuditDetailSchema.parse({
          ref: `catalog:${row.id}`,
          source: 'catalog',
          action: row.action,
          outcome: 'success',
          actorAccountId: row.actorAccountId ?? null,
          actorType: row.actorType,
          reason: row.reason ?? null,
          failureReason: null,
          correlationId: row.correlationId,
          entityType: row.variantId ? 'variant' : 'product',
          entityId: row.variantId ?? row.productId,
          createdAt: row.createdAt.toISOString(),
          intent: row.action,
          detail: {
            productId: row.productId,
            variantId: row.variantId ?? null,
          },
        });
      }
      case 'order': {
        const row = await this.prisma.db.orderTransitionAudit.findFirst({
          where: { id, tenantId },
        });
        if (!row) return null;
        return TenantAuditDetailSchema.parse({
          ref: `order:${row.id}`,
          source: 'order',
          action: `${row.intent}:${row.targetStatus}`,
          outcome: row.outcome === 'success' ? 'success' : 'failure',
          actorAccountId: row.actorAccountId ?? null,
          actorType: row.actorType,
          reason: row.reason ?? null,
          failureReason: row.failureReason ?? null,
          correlationId: row.correlationId,
          entityType: 'order',
          entityId: row.orderId,
          createdAt: row.createdAt.toISOString(),
          intent: row.intent,
          detail: {
            orderId: row.orderId,
            targetStatus: row.targetStatus,
            previousStatus: row.previousStatus ?? null,
            newStatus: row.newStatus ?? null,
            statusHistoryId: row.statusHistoryId ?? null,
            actorScope: row.actorScope,
          },
        });
      }
      case 'inventory': {
        const row = await this.prisma.db.inventoryAuditEvent.findFirst({
          where: { id, tenantId },
        });
        if (!row) return null;
        return TenantAuditDetailSchema.parse({
          ref: `inventory:${row.id}`,
          source: 'inventory',
          action: row.eventType,
          outcome: 'success',
          actorAccountId: row.initiatedBy,
          actorType: 'tenant',
          reason: row.reason,
          failureReason: null,
          correlationId:
            ((row.metadata as Record<string, unknown> | null)?.['correlationId'] as
              | string
              | undefined) ?? null,
          entityType: 'inventory',
          entityId: row.inventoryId,
          createdAt: row.createdAt.toISOString(),
          intent: row.eventType,
          detail: {
            inventoryId: row.inventoryId,
            beforeState: row.beforeState ?? null,
            afterState: row.afterState ?? null,
            metadata: sanitizeInventoryMetadata(row.metadata),
          },
        });
      }
      case 'settings': {
        const row = await this.prisma.db.tenantSettingsAudit.findFirst({
          where: { id, tenantId },
        });
        if (!row) return null;
        return TenantAuditDetailSchema.parse({
          ref: `settings:${row.id}`,
          source: 'settings',
          action: row.intent,
          outcome: row.outcome === 'success' ? 'success' : 'failure',
          actorAccountId: row.actorAccountId ?? null,
          actorType: row.actorType,
          reason: row.reason ?? null,
          failureReason: row.failureReason ?? null,
          correlationId: row.correlationId,
          entityType: 'tenant_settings',
          entityId: row.tenantId,
          createdAt: row.createdAt.toISOString(),
          intent: row.intent,
          detail: {
            changedKeys: row.changedKeys,
            beforeValues: row.beforeValues ?? null,
            afterValues: row.afterValues ?? null,
          },
        });
      }
    }
  }
}

/** SQL union normalizing every tenant-scoped audit source into one feed shape. */
function auditUnion(tenantId: string): Prisma.Sql {
  return Prisma.sql`
    SELECT 'catalog' AS source, id AS ref_id, "createdAt" AS occurred_at,
           "actorAccountId" AS actor, "actorType" AS actor_type,
           action, 'success' AS outcome,
           reason, NULL AS failure_reason, "correlationId" AS correlation_id,
           CASE WHEN "variantId" IS NOT NULL THEN 'variant' ELSE 'product' END AS entity_type,
           COALESCE("variantId", "productId") AS entity_id,
           "tenantId" AS tenant_id
    FROM "CatalogMutationAudit"
    WHERE "tenantId" = ${tenantId}
    UNION ALL
    SELECT 'order', id, "createdAt", "actorAccountId", "actorType",
           intent || ':' || "targetStatus", outcome,
           reason, "failureReason", "correlationId",
           'order', "orderId", "tenantId"
    FROM "OrderTransitionAudit"
    WHERE "tenantId" = ${tenantId}
    UNION ALL
    SELECT 'inventory', id, created_at, initiated_by,
           CASE WHEN initiated_by IN ('system', 'devin') THEN 'system' ELSE 'tenant' END,
           event_type, 'success',
           reason, NULL,
           (metadata->>'correlationId'),
           'inventory', inventory_id, tenant_id
    FROM inventory_audit_events
    WHERE tenant_id = ${tenantId}
    UNION ALL
    SELECT 'settings', id, "createdAt", "actorAccountId", "actorType",
           intent, outcome,
           reason, "failureReason", "correlationId",
           'tenant_settings', "tenantId", "tenantId"
    FROM "TenantSettingsAudit"
    WHERE "tenantId" = ${tenantId}
  `;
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

/**
 * Removes connection-level keys from trigger-written inventory metadata.
 * IP addresses and user agents never leave the audit surface; operational
 * keys (reason code, movement reference, correlation id) are preserved.
 */
function sanitizeInventoryMetadata(metadata: unknown): Record<string, unknown> | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const source = metadata as Record<string, unknown>;
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (key === 'ip_address' || key === 'user_agent' || key === 'table' || key === 'timestamp')
      continue;
    sanitized[key] = value;
  }
  return sanitized;
}
