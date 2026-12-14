import { z } from 'zod';

/**
 * Platform audit explorer contracts.
 *
 * @remarks
 * The feed normalizes existing append-only sources into a single bounded,
 * read-only envelope. Event references carry the source explicitly
 * (`<source>:<id>`) so detail lookups never guess which table owns a record.
 * No envelope contains raw before/after payloads, IP addresses, user agents,
 * or customer identifiers by construction.
 */

export const AdminAuditSourceSchema = z.enum([
  'auth',
  'staff',
  'tenant',
  'search',
  'policy',
  'platform',
]);
export type AdminAuditSource = z.infer<typeof AdminAuditSourceSchema>;

export const AdminAuditOutcomeSchema = z.enum(['succeeded', 'failed']);
export type AdminAuditOutcome = z.infer<typeof AdminAuditOutcomeSchema>;

const MAX_RANGE_DAYS = 92;

const AuditFiltersObjectSchema = z
  .object({
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
    actor: z.string().trim().min(1).max(100).optional(),
    action: z.string().trim().min(1).max(100).optional(),
    outcome: AdminAuditOutcomeSchema.optional(),
    correlationId: z.string().trim().min(1).max(100).optional(),
    source: AdminAuditSourceSchema.optional(),
  })
  .strict();

const auditRangeCheck = ({ from, to }: { from?: string; to?: string }) =>
  !from ||
  !to ||
  (new Date(to).getTime() - new Date(from).getTime() >= 0 &&
    new Date(to).getTime() - new Date(from).getTime() <= MAX_RANGE_DAYS * 86_400_000);

/** Bounded explorer filters. The time range cannot exceed 92 days. */
export const AdminAuditFiltersSchema = AuditFiltersObjectSchema.refine(
  auditRangeCheck,
  `Time range cannot exceed ${MAX_RANGE_DAYS} days`,
);
export type AdminAuditFilters = z.infer<typeof AdminAuditFiltersSchema>;

export const AdminAuditEventsQuerySchema = AuditFiltersObjectSchema.extend({
  cursor: z.string().max(200).optional(),
})
  .strict()
  .refine(auditRangeCheck, `Time range cannot exceed ${MAX_RANGE_DAYS} days`);

/** One normalized row in the audit feed. */
export const AdminAuditEventSchema = z.object({
  ref: z.string().regex(/^(auth|staff|tenant|search|policy|platform):[A-Za-z0-9_-]{1,64}$/),
  source: AdminAuditSourceSchema,
  occurredAt: z.iso.datetime(),
  actor: z.string().max(120),
  action: z.string().max(100),
  outcome: AdminAuditOutcomeSchema,
  reason: z.string().max(600).nullable(),
  correlationId: z.string().max(100).nullable(),
  entityType: z.string().max(80).nullable(),
  entityReference: z.string().max(100).nullable(),
});
export type AdminAuditEvent = z.infer<typeof AdminAuditEventSchema>;

export const AdminAuditEventsResponseSchema = z.object({
  events: z.array(AdminAuditEventSchema).max(50),
  hasMore: z.boolean(),
  nextCursor: z.string().max(200).nullable(),
});
export type AdminAuditEventsResponse = z.infer<typeof AdminAuditEventsResponseSchema>;

/** Distinct action values currently present per source (bounded). */
export const AdminAuditActionsResponseSchema = z.object({
  actions: z
    .array(
      z.object({
        source: AdminAuditSourceSchema,
        action: z.string().min(1).max(100),
      }),
    )
    .max(200),
});

/** A server-computed safe field shown on the detail page. */
export const AdminAuditDetailFieldSchema = z.object({
  key: z.string().min(1).max(60),
  label: z.string().min(1).max(120),
  value: z.string().max(1000),
});

export const AdminAuditEventDetailResponseSchema = z.object({
  event: AdminAuditEventSchema,
  fields: z.array(AdminAuditDetailFieldSchema).max(30),
});
export type AdminAuditEventDetailResponse = z.infer<typeof AdminAuditEventDetailResponseSchema>;

/** Saved views (per-staff filter sets). */
export const AdminAuditSavedViewSchema = z.object({
  id: z.string().ulid(),
  name: z.string().min(1).max(80),
  filters: AdminAuditFiltersSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type AdminAuditSavedView = z.infer<typeof AdminAuditSavedViewSchema>;

export const AdminAuditSavedViewsResponseSchema = z.object({
  views: z.array(AdminAuditSavedViewSchema).max(50),
});
export type AdminAuditSavedViewsResponse = z.infer<typeof AdminAuditSavedViewsResponseSchema>;

export const AdminAuditSavedViewCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    filters: AdminAuditFiltersSchema,
  })
  .strict();

export const AdminAuditSavedViewResponseSchema = z.object({
  view: AdminAuditSavedViewSchema,
});
export type AdminAuditSavedViewResponse = z.infer<typeof AdminAuditSavedViewResponseSchema>;

/** Audit export: requires a bounded time range and explicit confirmation. */
export const AdminAuditExportRequestSchema = z
  .object({
    filters: AuditFiltersObjectSchema.extend({
      from: z.iso.datetime(),
      to: z.iso.datetime(),
    })
      .strict()
      .refine(auditRangeCheck, `Time range cannot exceed ${MAX_RANGE_DAYS} days`),
    reason: z.string().trim().min(1).max(400),
    confirmed: z.literal(true),
  })
  .strict();

export const AdminAuditExportResponseSchema = z.object({
  exportReference: z.string().ulid(),
  correlationId: z.string().max(100),
  rowCount: z.number().int().nonnegative().safe(),
  truncated: z.boolean(),
  csv: z.string().max(4_000_000),
});
export type AdminAuditExportResponse = z.infer<typeof AdminAuditExportResponseSchema>;
