import { z } from 'zod';

import { CorrelationIdSchema, TenantIdSchema, ULIDSchema } from '../ids';

/** Tenant lifecycle states currently governed by the platform. `pending` and `rejected` are onboarding states: self-registered tenants start `pending` and become operable only after platform approval. */
export const AdminTenantStatusSchema = z.enum(['pending', 'active', 'suspended', 'rejected']);
export type AdminTenantStatus = z.infer<typeof AdminTenantStatusSchema>;

function isExactUtcCalendarDate(value: string): boolean {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.getTime()) &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() + 1 === month &&
    date.getUTCDate() === day
  );
}

const tenantDateParameterSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isExactUtcCalendarDate, {
    message: 'Expected a valid calendar date',
  });

/** Query-string contract for the bounded platform tenant directory. */
export const AdminTenantListQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(160).optional(),
    status: AdminTenantStatusSchema.optional(),
    created_from: tenantDateParameterSchema.optional(),
    created_to: tenantDateParameterSchema.optional(),
    page: z.coerce.number().int().min(1).max(1_000_000).default(1),
    page_size: z.coerce
      .number()
      .int()
      .refine((value) => [10, 20, 50].includes(value), {
        message: 'Expected page_size to be one of 10, 20, or 50',
      })
      .default(10),
  })
  .superRefine((value, context) => {
    if (
      value.created_from &&
      value.created_to &&
      Date.parse(`${value.created_from}T00:00:00.000Z`) >
        Date.parse(`${value.created_to}T00:00:00.000Z`)
    ) {
      context.addIssue({
        code: 'custom',
        path: ['created_to'],
        message: 'created_to must not precede created_from',
      });
    }
  });
export type AdminTenantListQuery = z.infer<typeof AdminTenantListQuerySchema>;

/** Minimal platform-safe tenant row exposed in the read-only directory. */
export const AdminTenantListItemSchema = z.object({
  id: TenantIdSchema,
  name: z.string().min(1),
  status: AdminTenantStatusSchema,
  createdAt: z.iso.datetime(),
});
export type AdminTenantListItem = z.infer<typeof AdminTenantListItemSchema>;

/** Bounded paginated response contract for the platform tenant directory. */
export const AdminTenantListResponseSchema = z.object({
  tenants: z.array(AdminTenantListItemSchema),
  pagination: z.object({
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
  }),
});
export type AdminTenantListResponse = z.infer<typeof AdminTenantListResponseSchema>;

const utcCalendarDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Aggregate tenant count for one lifecycle status. */
export const AdminTenantStatusCountSchema = z.object({
  status: AdminTenantStatusSchema,
  count: z.number().int().nonnegative().safe(),
});
export type AdminTenantStatusCount = z.infer<typeof AdminTenantStatusCountSchema>;

/** One UTC calendar-day tenant-creation count. Zero counts are explicit. */
export const AdminTenantCreationTrendPointSchema = z.object({
  date: utcCalendarDateSchema,
  count: z.number().int().nonnegative().safe(),
});
export type AdminTenantCreationTrendPoint = z.infer<typeof AdminTenantCreationTrendPointSchema>;

/**
 * Privacy-safe platform tenant aggregate metrics.
 *
 * @remarks Counts expose no tenant rows, customer data, business records, or
 * identifiers. Creation trend buckets use UTC calendar dates and are bounded to
 * thirty days so the payload remains small and operationally scoped.
 */
export const AdminTenantMetricsResponseSchema = z.object({
  generatedAt: z.iso.datetime(),
  bucketTimezone: z.literal('UTC'),
  total: z.number().int().nonnegative().safe(),
  byStatus: z.array(AdminTenantStatusCountSchema).max(4),
  createdLast30d: z.array(AdminTenantCreationTrendPointSchema).max(30),
});
export type AdminTenantMetricsResponse = z.infer<typeof AdminTenantMetricsResponseSchema>;

/** Aggregate count value, or `null` when that specific platform-safe count is unavailable. */
export const AdminTenantAggregateCountSchema = z.number().int().nonnegative().nullable();

/** Path parameters for one platform tenant detail lookup. */
export const AdminTenantDetailParamsSchema = z.object({
  tenantId: TenantIdSchema.max(160),
});
export type AdminTenantDetailParams = z.infer<typeof AdminTenantDetailParamsSchema>;

/** Platform-safe aggregate counts for tenant observability; no customer or business records are exposed. */
export const AdminTenantDetailStatsSchema = z.object({
  products: AdminTenantAggregateCountSchema,
  publishedProducts: AdminTenantAggregateCountSchema,
  orders: AdminTenantAggregateCountSchema,
  payments: AdminTenantAggregateCountSchema,
  memberships: AdminTenantAggregateCountSchema,
  searchConfigurations: AdminTenantAggregateCountSchema,
});
export type AdminTenantDetailStats = z.infer<typeof AdminTenantDetailStatsSchema>;

/** Bounded tenant governance/compliance flag allowlist. */
export const AdminTenantGovernanceFlagCodeSchema = z.enum([
  'manual_review',
  'compliance_review',
  'verification_required',
  'risk_watch',
]);
export type AdminTenantGovernanceFlagCode = z.infer<typeof AdminTenantGovernanceFlagCodeSchema>;

/** Active governance flag with the optional justification recorded at application time. */
export const AdminTenantGovernanceFlagSchema = z.object({
  code: AdminTenantGovernanceFlagCodeSchema,
  note: z.string().min(1).max(500).optional(),
  createdAt: z.iso.datetime(),
});
export type AdminTenantGovernanceFlag = z.infer<typeof AdminTenantGovernanceFlagSchema>;

/** One recent tenant governance event linked back to the immutable audit surface. */
export const AdminTenantGovernanceHistoryEventSchema = z.object({
  id: ULIDSchema,
  action: z.string().min(1).max(80),
  flag: AdminTenantGovernanceFlagCodeSchema.optional(),
  reason: z.string().min(1).max(500),
  correlationId: CorrelationIdSchema,
  occurredAt: z.iso.datetime(),
});
export type AdminTenantGovernanceHistoryEvent = z.infer<
  typeof AdminTenantGovernanceHistoryEventSchema
>;

/** Read-only platform-safe tenant detail response. */
export const AdminTenantDetailResponseSchema = z.object({
  tenant: AdminTenantListItemSchema.extend({ updatedAt: z.iso.datetime() }),
  governance: z.object({
    flags: z.array(AdminTenantGovernanceFlagSchema),
    recentEvents: z.array(AdminTenantGovernanceHistoryEventSchema).max(10),
  }),
  compliance: z.object({
    legalName: z.string().nullable(),
    businessForm: z.string().nullable(),
    tinNumber: z.string().nullable(),
    commercialRegistrationNumber: z.string().nullable(),
    businessLicenseNumber: z.string().nullable(),
    licenseRenewedUntil: z.string().nullable(),
    verificationStatus: z.enum(['unverified', 'pending_review', 'verified', 'rejected']),
  }),
  stats: AdminTenantDetailStatsSchema,
});
export type AdminTenantDetailResponse = z.infer<typeof AdminTenantDetailResponseSchema>;

/** Platform governance request for changing one tenant lifecycle status. */
export const AdminTenantStatusUpdateRequestSchema = z.object({
  status: AdminTenantStatusSchema,
  reason: z.string().trim().min(8).max(500),
});
export type AdminTenantStatusUpdateRequest = z.infer<typeof AdminTenantStatusUpdateRequestSchema>;

/** Result of one governance transition plus its durable audit reference. */
export const AdminTenantStatusUpdateResponseSchema = z.object({
  tenant: AdminTenantListItemSchema.extend({ updatedAt: z.iso.datetime() }),
  audit: z.object({
    id: ULIDSchema,
    action: z.enum([
      'suspend_tenant',
      'reinstate_tenant',
      'approve_tenant_onboarding',
      'reject_tenant_onboarding',
    ]),
    correlationId: CorrelationIdSchema,
    occurredAt: z.iso.datetime(),
  }),
});
export type AdminTenantStatusUpdateResponse = z.infer<typeof AdminTenantStatusUpdateResponseSchema>;

/** Platform governance request for adding or removing one bounded tenant flag. */
export const AdminTenantGovernanceFlagUpdateRequestSchema = z.object({
  action: z.enum(['add', 'remove']),
  flag: AdminTenantGovernanceFlagCodeSchema,
  reason: z.string().trim().min(8).max(500),
});
export type AdminTenantGovernanceFlagUpdateRequest = z.infer<
  typeof AdminTenantGovernanceFlagUpdateRequestSchema
>;

/** Result of one tenant flag governance action plus its durable audit reference. */
export const AdminTenantGovernanceFlagUpdateResponseSchema = z.object({
  governance: z.object({
    flags: z.array(AdminTenantGovernanceFlagSchema),
  }),
  audit: z.object({
    id: ULIDSchema,
    action: z.enum(['add_tenant_flag', 'remove_tenant_flag']),
    flag: AdminTenantGovernanceFlagCodeSchema,
    correlationId: CorrelationIdSchema,
    occurredAt: z.iso.datetime(),
  }),
});
export type AdminTenantGovernanceFlagUpdateResponse = z.infer<
  typeof AdminTenantGovernanceFlagUpdateResponseSchema
>;

/** Merchant licensing verification states governed by the platform. */
export const AdminTenantVerificationStatusSchema = z.enum([
  'unverified',
  'pending_review',
  'verified',
  'rejected',
]);
export type AdminTenantVerificationStatus = z.infer<typeof AdminTenantVerificationStatusSchema>;

/** Platform governance request for changing one tenant licensing verification state. */
export const AdminTenantVerificationUpdateRequestSchema = z.object({
  status: AdminTenantVerificationStatusSchema.exclude(['unverified']),
  reason: z.string().trim().min(8).max(500),
});
export type AdminTenantVerificationUpdateRequest = z.infer<
  typeof AdminTenantVerificationUpdateRequestSchema
>;

/** Result of one verification transition plus its durable audit reference. */
export const AdminTenantVerificationUpdateResponseSchema = z.object({
  tenantId: TenantIdSchema,
  verificationStatus: AdminTenantVerificationStatusSchema,
  audit: z.object({
    id: ULIDSchema,
    action: z.enum(['verify_tenant_license', 'reject_tenant_license', 'pend_tenant_license']),
    correlationId: CorrelationIdSchema,
    occurredAt: z.iso.datetime(),
  }),
});
export type AdminTenantVerificationUpdateResponse = z.infer<
  typeof AdminTenantVerificationUpdateResponseSchema
>;

/** Platform view of tenant-owned compliance profile data used for licensing review. */
export const AdminTenantComplianceProfileSchema = z.object({
  legalName: z.string().nullable(),
  businessForm: z.string().nullable(),
  tinNumber: z.string().nullable(),
  commercialRegistrationNumber: z.string().nullable(),
  businessLicenseNumber: z.string().nullable(),
  licenseRenewedUntil: z.string().nullable(),
  verificationStatus: AdminTenantVerificationStatusSchema,
});
export type AdminTenantComplianceProfile = z.infer<typeof AdminTenantComplianceProfileSchema>;
