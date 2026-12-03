import { z } from 'zod';

/**
 * Tenant-owned store profile settings contracts.
 *
 * @remarks
 * Bounded tenant-owned configuration only. Platform-governed fields (tenant
 * lifecycle status, provisioning identity) are never editable here. Every
 * mutation requires an explicit reason and returns durable audit evidence.
 */

/** Current tenant-owned settings state. */
export const TenantSettingsSchema = z.object({
  /** Store display name. */
  name: z.string().min(1).max(200),
  /** Storefront description, or null when not set. */
  description: z.string().max(2000).nullable(),
  /** Last modification timestamp. */
  updatedAt: z.string().datetime(),
});
export type TenantSettings = z.infer<typeof TenantSettingsSchema>;

/** Tenant settings mutation request. At least one editable field is required. */
export const UpdateTenantSettingsRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    /** Governance reason, minimum 10 characters, recorded in audit evidence. */
    reason: z.string().trim().min(10).max(1000),
  })
  .refine((value) => value.name !== undefined || value.description !== undefined, {
    message: 'At least one settings field must be provided',
  });
export type UpdateTenantSettingsRequest = z.infer<typeof UpdateTenantSettingsRequestSchema>;

/** Tenant settings mutation response with truthful audit evidence. */
export const TenantSettingsMutationResponseSchema = z.object({
  settings: TenantSettingsSchema,
  /** Durable audit row identifier written transactionally with the mutation. */
  auditReference: z.string().min(1),
  /** Correlation identifier echoed through the request chain. */
  correlationId: z.string().min(1),
});
export type TenantSettingsMutationResponse = z.infer<typeof TenantSettingsMutationResponseSchema>;
