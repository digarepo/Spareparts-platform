import { z } from 'zod';

/**
 * Tenant-scoped audit visibility contracts.
 *
 * @remarks
 * Read-only normalized feed over the append-only tenant-scoped audit sources
 * (catalog mutations, order transitions, inventory events, settings changes).
 * Event references are `<source>:<id>` so one detail endpoint can resolve
 * across sources. Rows never expose customer identity, raw before/after
 * payloads, or platform-internal data.
 */

export const TenantAuditSourceSchema = z.enum(['catalog', 'order', 'inventory', 'settings']);
export type TenantAuditSource = z.infer<typeof TenantAuditSourceSchema>;

/** One normalized tenant audit feed row. */
export const TenantAuditEventSchema = z.object({
  /** Stable event reference in `<source>:<id>` form. */
  ref: z.string().min(1),
  source: TenantAuditSourceSchema,
  /** Action classification as recorded by the source, for example `product.update`. */
  action: z.string().min(1),
  outcome: z.enum(['success', 'failure']),
  /** Actor account identifier, or null for system-mediated rows. */
  actorAccountId: z.string().nullable(),
  actorType: z.string(),
  /**
   * Human actor identity within the tenant boundary: the staff display name,
   * the authorized sign-in email when no name exists, `System` for
   * system-mediated rows, or null when the account no longer resolves.
   */
  actorDisplay: z.string().nullable().optional(),
  reason: z.string().nullable(),
  failureReason: z.string().nullable(),
  correlationId: z.string().nullable(),
  /** Primary targeted entity kind, for example `product` or `order`. */
  entityType: z.string(),
  entityId: z.string().nullable(),
  createdAt: z.string().datetime(),
});
export type TenantAuditEvent = z.infer<typeof TenantAuditEventSchema>;

/** Bounded tenant audit list query. */
export const TenantAuditListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  source: TenantAuditSourceSchema.optional(),
  outcome: z.enum(['success', 'failure']).optional(),
  actor: z.string().min(1).optional(),
  correlationId: z.string().min(1).optional(),
  /** ISO datetime lower bound, inclusive. */
  from: z.string().datetime().optional(),
  /** ISO datetime upper bound, inclusive. */
  to: z.string().datetime().optional(),
});
export type TenantAuditListQuery = z.infer<typeof TenantAuditListQuerySchema>;

export const TenantAuditListResponseSchema = z.object({
  events: z.array(TenantAuditEventSchema),
  pagination: z.object({
    page: z.number().int().min(1),
    limit: z.number().int().min(1),
    total: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
  }),
});
export type TenantAuditListResponse = z.infer<typeof TenantAuditListResponseSchema>;

/** Detailed single-event view with source-specific structured detail. */
export const TenantAuditDetailSchema = TenantAuditEventSchema.extend({
  /** Intent classification where the source distinguishes intent from outcome. */
  intent: z.string().nullable(),
  /** Source-specific structured detail, for example changed settings keys or transition statuses. */
  detail: z.record(z.string(), z.unknown()),
});
export type TenantAuditDetail = z.infer<typeof TenantAuditDetailSchema>;
