import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AdminAuditActionsResponseSchema,
  AdminAuditEventDetailResponseSchema,
  AdminAuditEventsQuerySchema,
  AdminAuditEventsResponseSchema,
  AdminAuditExportRequestSchema,
  AdminAuditExportResponseSchema,
  AdminAuditFiltersSchema,
  AdminAuditSavedViewCreateSchema,
  AdminAuditSavedViewResponseSchema,
  AdminAuditSavedViewsResponseSchema,
  AdminAuditSourceSchema,
  type AdminAuditEventDetailResponse,
  type AdminAuditEventsResponse,
  type AdminAuditExportResponse,
  type AdminAuditFilters,
  type AdminAuditSavedViewResponse,
  type AdminAuditSavedViewsResponse,
  type AdminAuditSource,
} from '@spareparts/contracts/admin';
import { generateULID } from '@spareparts/contracts';
import type { RequestContext } from '@spareparts/contracts';
import { AuthService } from '../../auth/auth.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';

const PAGE_SIZE = 50;
const EXPORT_ROW_LIMIT = 1000;
const MAX_SAVED_VIEWS = 50;

type FeedRow = {
  source: string;
  ref_id: string;
  occurred_at: Date;
  actor: string;
  action: string;
  outcome: string;
  reason: string | null;
  correlation_id: string | null;
  entity_type: string | null;
  entity_id: string | null;
};

/**
 * Read-only platform audit explorer over the existing append-only sources.
 *
 * @remarks The feed is a server-side UNION of audit tables. Every projection
 * is explicit: IP addresses, user agents, raw before/after payloads, and
 * customer identifiers are never selected. Writes (saved views, export
 * records) are permission-gated and RLS-constrained to the owning account.
 */
@Injectable()
export class AuditAdminService {
  constructor(
    private readonly authService: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  async listEvents(input: unknown, auth: AuthContext): Promise<AdminAuditEventsResponse> {
    await this.requirePermission(auth, 'view:audit');
    const parsed = AdminAuditEventsQuerySchema.safeParse(input ?? {});
    if (!parsed.success) throw new BadRequestException('Invalid audit filters');
    const { cursor, ...filters } = parsed.data;

    let cursorTs: Date | undefined;
    let cursorId: string | undefined;
    if (cursor) {
      const separator = cursor.lastIndexOf('|');
      if (separator <= 0) throw new BadRequestException('Invalid audit page cursor');
      cursorTs = new Date(cursor.slice(0, separator));
      cursorId = cursor.slice(separator + 1);
      if (Number.isNaN(cursorTs.getTime()) || !cursorId) {
        throw new BadRequestException('Invalid audit page cursor');
      }
    }

    const rows = await this.queryFeed(filters, PAGE_SIZE + 1, cursorTs, cursorId);
    const events = rows.slice(0, PAGE_SIZE).map((row) => ({
      ref: `${row.source}:${row.ref_id}`,
      source: row.source,
      occurredAt: row.occurred_at.toISOString(),
      actor: row.actor,
      action: row.action,
      outcome: row.outcome,
      reason: row.reason,
      correlationId: row.correlation_id,
      entityType: row.entity_type,
      entityReference: row.entity_id,
    }));
    const last = rows[PAGE_SIZE - 1];
    return AdminAuditEventsResponseSchema.parse({
      events,
      hasMore: rows.length > PAGE_SIZE,
      nextCursor:
        rows.length > PAGE_SIZE && last
          ? `${last.occurred_at.toISOString()}|${last.ref_id}`
          : null,
    });
  }

  async listActions(auth: AuthContext) {
    await this.requirePermission(auth, 'view:audit');
    const [authRows, staffRows, tenantRows, searchRows, platformRows] = await Promise.all([
      this.prisma.db.authEvent.findMany({
        select: { eventType: true },
        distinct: ['eventType'],
        take: 100,
      }),
      this.prisma.db.staffGovernanceEvent.findMany({
        select: { action: true },
        distinct: ['action'],
        take: 50,
      }),
      this.prisma.db.tenantGovernanceEvent.findMany({
        select: { action: true },
        distinct: ['action'],
        take: 50,
      }),
      this.prisma.db.searchAuditLog.findMany({
        select: { changeType: true },
        distinct: ['changeType'],
        take: 50,
      }),
      this.prisma.db.platformAuditEvent.findMany({
        select: { action: true },
        distinct: ['action'],
        take: 50,
      }),
    ]);
    const actions = [
      ...authRows.map((row) => ({ source: 'auth' as const, action: row.eventType })),
      ...staffRows.map((row) => ({ source: 'staff' as const, action: row.action })),
      ...tenantRows.map((row) => ({ source: 'tenant' as const, action: row.action })),
      ...searchRows.map((row) => ({ source: 'search' as const, action: row.changeType })),
      { source: 'policy' as const, action: 'policy_deployment' },
      ...platformRows.map((row) => ({ source: 'platform' as const, action: row.action })),
    ].slice(0, 200);
    return AdminAuditActionsResponseSchema.parse({ actions });
  }

  async getEvent(eventRef: string, auth: AuthContext): Promise<AdminAuditEventDetailResponse> {
    await this.requirePermission(auth, 'view:audit');
    const separator = eventRef.indexOf(':');
    const sourceInput = separator > 0 ? eventRef.slice(0, separator) : '';
    const id = separator > 0 ? eventRef.slice(separator + 1) : eventRef;
    const sourceParsed = AdminAuditSourceSchema.safeParse(sourceInput);
    // Bare ids keep backward compatibility with the original policy audit route.
    const source: AdminAuditSource = sourceParsed.success ? sourceParsed.data : 'policy';
    if (!id || id.length > 64 || !/^[A-Za-z0-9_-]+$/.test(id)) {
      throw new BadRequestException('Invalid audit event reference');
    }

    const resolved = await this.fetchDetail(source, id);
    if (!resolved) throw new NotFoundException('Audit event not found');
    return AdminAuditEventDetailResponseSchema.parse(resolved);
  }

  async listViews(auth: AuthContext): Promise<AdminAuditSavedViewsResponse> {
    await this.requirePermission(auth, 'view:audit');
    const rows = await this.prisma.db.adminAuditSavedView.findMany({
      orderBy: { createdAt: 'asc' },
      take: MAX_SAVED_VIEWS + 1,
    });
    return AdminAuditSavedViewsResponseSchema.parse({
      views: rows.slice(0, MAX_SAVED_VIEWS).map((row) => ({
        id: row.id,
        name: row.name,
        filters: AdminAuditFiltersSchema.parse(row.filters),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
    });
  }

  async createView(input: unknown, auth: AuthContext): Promise<AdminAuditSavedViewResponse> {
    await this.requirePermission(auth, 'act:audit');
    const parsed = AdminAuditSavedViewCreateSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Invalid saved view');
    const existing = await this.prisma.db.adminAuditSavedView.count();
    if (existing >= MAX_SAVED_VIEWS) {
      throw new ConflictException(`Saved views are limited to ${MAX_SAVED_VIEWS} per account`);
    }
    try {
      const row = await this.prisma.db.adminAuditSavedView.create({
        data: {
          id: generateULID(),
          accountId: auth.accountId,
          name: parsed.data.name,
          filters: parsed.data.filters,
        },
      });
      return AdminAuditSavedViewResponseSchema.parse({
        view: {
          id: row.id,
          name: row.name,
          filters: row.filters,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A saved view with this name already exists');
      }
      throw error;
    }
  }

  async deleteView(viewId: string, auth: AuthContext): Promise<{ deleted: true }> {
    await this.requirePermission(auth, 'act:audit');
    const result = await this.prisma.db.adminAuditSavedView.deleteMany({ where: { id: viewId } });
    if (result.count === 0) throw new NotFoundException('Saved view not found');
    return { deleted: true };
  }

  async exportEvents(
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<AdminAuditExportResponse> {
    await this.requirePermission(auth, 'act:audit');
    const parsed = AdminAuditExportRequestSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Invalid audit export request');
    const { filters, reason } = parsed.data;

    const rows = await this.queryFeed(filters, EXPORT_ROW_LIMIT + 1);
    const truncated = rows.length > EXPORT_ROW_LIMIT;
    const page = rows.slice(0, EXPORT_ROW_LIMIT);
    const csv = toCsv(page);

    const exportReference = generateULID();
    await this.prisma.db.platformAuditEvent.create({
      data: {
        id: exportReference,
        actorAccountId: auth.accountId,
        action: 'audit_export',
        outcome: 'succeeded',
        entityType: 'audit_feed',
        entityId: null,
        detail: {
          from: filters.from,
          to: filters.to,
          actor: filters.actor ?? null,
          action: filters.action ?? null,
          outcome: filters.outcome ?? null,
          source: filters.source ?? null,
          correlationId: filters.correlationId ?? null,
          rowCount: page.length,
          truncated,
        },
        reason,
        correlationId: requestContext.correlationId,
      },
    });

    return AdminAuditExportResponseSchema.parse({
      exportReference,
      correlationId: requestContext.correlationId,
      rowCount: page.length,
      truncated,
      csv,
    });
  }

  private async queryFeed(
    filters: AdminAuditFilters,
    limit: number,
    cursorTs?: Date,
    cursorId?: string,
  ) {
    const conditions: Prisma.Sql[] = [];
    if (filters.from) conditions.push(Prisma.sql`e.occurred_at >= ${new Date(filters.from)}`);
    if (filters.to) conditions.push(Prisma.sql`e.occurred_at <= ${new Date(filters.to)}`);
    if (filters.actor) conditions.push(Prisma.sql`e.actor = ${filters.actor}`);
    if (filters.action) conditions.push(Prisma.sql`e.action = ${filters.action}`);
    if (filters.outcome) conditions.push(Prisma.sql`e.outcome = ${filters.outcome}`);
    if (filters.correlationId)
      conditions.push(Prisma.sql`e.correlation_id = ${filters.correlationId}`);
    if (filters.source) conditions.push(Prisma.sql`e.source = ${filters.source}`);
    if (cursorTs && cursorId) {
      conditions.push(
        Prisma.sql`(e.occurred_at < ${cursorTs} OR (e.occurred_at = ${cursorTs} AND e.ref_id < ${cursorId}))`,
      );
    }
    const where = conditions.length
      ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`
      : Prisma.empty;

    // $queryRaw bypasses per-operation RLS context; the feed must run inside an
    // RLS-scoped transaction or FORCE-RLS source tables silently return zero rows.
    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      return await tx.$queryRaw<FeedRow[]>`
      SELECT * FROM (
        SELECT 'auth' AS source, id AS ref_id, "timestamp" AS occurred_at,
               COALESCE("accountId", "identityId", 'unknown') AS actor,
               "eventType" AS action,
               CASE WHEN success THEN 'succeeded' ELSE 'failed' END AS outcome,
               "failureReason" AS reason, "sessionId" AS correlation_id,
               'account' AS entity_type, "accountId" AS entity_id
        FROM auth_events
        UNION ALL
        SELECT 'staff', id, created_at, actor_account_id, action, 'succeeded', reason,
               correlation_id, 'staff', account_id
        FROM staff_governance_events
        UNION ALL
        SELECT 'tenant', id, created_at, actor_account_id, action, 'succeeded', reason,
               correlation_id, 'tenant', tenant_id
        FROM tenant_governance_events
        UNION ALL
        SELECT 'search', id, created_at, actor_id, change_type,
               CASE WHEN change_type LIKE '%_failed' THEN 'failed' ELSE 'succeeded' END,
               reason, correlation_id, entity_type, entity_id
        FROM search_audit_log
        UNION ALL
        SELECT 'policy', id, recorded_at, actor, 'policy_deployment', 'succeeded', reason,
               correlation_id, 'policy', policy_id
        FROM policy_deployment_snapshots
        UNION ALL
        SELECT 'platform', id, created_at, actor_account_id, action, outcome, reason,
               correlation_id, entity_type, entity_id
        FROM platform_audit_events
      ) e
      ${where}
      ORDER BY e.occurred_at DESC, e.ref_id DESC
      LIMIT ${limit}
    `;
    });
  }

  private async fetchDetail(source: AdminAuditSource, id: string) {
    switch (source) {
      case 'auth': {
        const row = await this.prisma.db.authEvent.findFirst({ where: { id } });
        if (!row) return null;
        return detailEnvelope('auth', row.id, row.timestamp, {
          actor: row.accountId ?? row.identityId ?? 'unknown',
          action: row.eventType,
          outcome: row.success ? 'succeeded' : 'failed',
          reason: row.failureReason,
          correlationId: row.sessionId,
          entityType: 'account',
          entityReference: row.accountId,
          fields: [
            ['scope', 'Scope', row.scope ?? 'Not recorded'],
            ['success', 'Outcome', row.success ? 'Succeeded' : 'Failed'],
            ['failureReason', 'Failure reason', row.failureReason ?? 'None'],
            ['sessionReference', 'Session reference', row.sessionId ?? 'None'],
          ],
        });
      }
      case 'staff': {
        const row = await this.prisma.db.staffGovernanceEvent.findFirst({ where: { id } });
        if (!row) return null;
        return detailEnvelope('staff', row.id, row.createdAt, {
          actor: row.actorAccountId,
          action: row.action,
          outcome: 'succeeded',
          reason: row.reason,
          correlationId: row.correlationId,
          entityType: 'staff',
          entityReference: row.accountId,
          fields: [
            ['subject', 'Staff account', row.accountId],
            ['role', 'Role', row.roleCode ?? 'None'],
          ],
        });
      }
      case 'tenant': {
        const row = await this.prisma.db.tenantGovernanceEvent.findFirst({ where: { id } });
        if (!row) return null;
        return detailEnvelope('tenant', row.id, row.createdAt, {
          actor: row.actorAccountId,
          action: row.action,
          outcome: 'succeeded',
          reason: row.reason,
          correlationId: row.correlationId,
          entityType: 'tenant',
          entityReference: row.tenantId,
          fields: [
            ['tenant', 'Tenant reference', row.tenantId],
            ['flag', 'Flag', row.flag ?? 'None'],
            ['transition', 'Status change', `${row.previousStatus} to ${row.nextStatus}`],
          ],
        });
      }
      case 'search': {
        const row = await this.prisma.db.searchAuditLog.findFirst({ where: { id } });
        if (!row) return null;
        return detailEnvelope('search', row.id, row.createdAt, {
          actor: row.actorId,
          action: row.changeType,
          outcome: row.changeType.endsWith('_failed') ? 'failed' : 'succeeded',
          reason: row.reason,
          correlationId: row.correlationId,
          entityType: row.entityType,
          entityReference: row.entityId,
          fields: [
            ['entityType', 'Entity type', row.entityType],
            ['entity', 'Entity reference', row.entityId ?? 'None'],
            ['changedFields', 'Changed fields', changedFields(row.beforeState, row.afterState)],
          ],
        });
      }
      case 'policy': {
        const row = await this.prisma.db.policyDeploymentSnapshot.findFirst({ where: { id } });
        if (!row) return null;
        const snapshot = row.snapshot as { name?: string; id?: string } | null;
        return detailEnvelope('policy', row.id, row.recordedAt, {
          actor: row.actor,
          action: 'policy_deployment',
          outcome: 'succeeded',
          reason: row.reason,
          correlationId: row.correlationId,
          entityType: 'policy',
          entityReference: row.policyId,
          fields: [
            ['deployment', 'Deployment', row.deploymentRef],
            ['policy', 'Policy', snapshot?.name ?? row.policyId],
          ],
        });
      }
      case 'platform': {
        const row = await this.prisma.db.platformAuditEvent.findFirst({ where: { id } });
        if (!row) return null;
        const detail = (row.detail ?? {}) as Record<string, unknown>;
        const fields: [string, string, string][] = [];
        if (typeof detail.rowCount === 'number') {
          fields.push(['rowCount', 'Rows exported', String(detail.rowCount)]);
        }
        if (typeof detail.truncated === 'boolean') {
          fields.push(['truncated', 'Truncated', detail.truncated ? 'Yes' : 'No']);
        }
        if (typeof detail.from === 'string' && typeof detail.to === 'string') {
          fields.push(['range', 'Exported range', `${detail.from} to ${detail.to}`]);
        }
        return detailEnvelope('platform', row.id, row.createdAt, {
          actor: row.actorAccountId,
          action: row.action,
          outcome: row.outcome === 'failed' ? 'failed' : 'succeeded',
          reason: row.reason,
          correlationId: row.correlationId,
          entityType: row.entityType,
          entityReference: row.entityId,
          fields,
        });
      }
    }
  }

  private async requirePermission(auth: AuthContext, permission: string): Promise<void> {
    if (auth.scope !== 'platform') throw new ForbiddenException('Platform context is required');
    const authorization = await this.authService.getAuthorizationContext(auth.accountId);
    if (!authorization.permissions.includes(permission)) {
      throw new ForbiddenException(`The ${permission} permission is required`);
    }
  }
}

function detailEnvelope(
  source: AdminAuditSource,
  id: string,
  occurredAt: Date,
  input: {
    actor: string;
    action: string;
    outcome: 'succeeded' | 'failed';
    reason: string | null;
    correlationId: string | null;
    entityType: string | null;
    entityReference: string | null;
    fields: [string, string, string][];
  },
) {
  return {
    event: {
      ref: `${source}:${id}`,
      source,
      occurredAt: occurredAt.toISOString(),
      actor: input.actor,
      action: input.action,
      outcome: input.outcome,
      reason: input.reason,
      correlationId: input.correlationId,
      entityType: input.entityType,
      entityReference: input.entityReference,
    },
    fields: input.fields.map(([key, label, value]) => ({ key, label, value })),
  };
}

/** Names of fields that differ between before/after snapshots, never values. */
function changedFields(before: unknown, after: unknown): string {
  const keys = new Set<string>();
  for (const value of [before, after]) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const key of Object.keys(value)) keys.add(key);
    }
  }
  return keys.size ? [...keys].sort().join(', ') : 'Not recorded';
}

function toCsv(rows: FeedRow[]): string {
  const header = 'ref,occurred_at,source,actor,action,outcome,reason,correlation_id,entity_type,entity_reference';
  const escape = (value: string | null) =>
    value === null ? '' : `"${value.replace(/"/g, '""')}"`;
  const lines = rows.map((row) =>
    [
      `"${row.source}:${row.ref_id}"`,
      `"${row.occurred_at.toISOString()}"`,
      `"${row.source}"`,
      escape(row.actor),
      escape(row.action),
      `"${row.outcome}"`,
      escape(row.reason),
      escape(row.correlation_id),
      escape(row.entity_type),
      escape(row.entity_id),
    ].join(','),
  );
  return [header, ...lines].join('\n');
}
