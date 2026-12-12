import { z } from 'zod';
import { EthiopianPhoneSchema } from '../checkout/value-objects';

/**
 * Personal profile contracts for tenant staff members.
 *
 * @remarks
 * Mirrors the platform staff profile shape with tenant-specific governance:
 * the owner reads and updates only their own record, enforced by RLS
 * owner-scoping on staff_profiles. Email is the sign-in identifier and is
 * never editable through this surface. Roles are read-only echoes of the
 * member's tenant role assignments.
 */

const NameSchema = z.string().trim().min(1).max(60);

export const TenantProfileUpdateSchema = z
  .object({
    firstName: NameSchema.optional(),
    middleName: NameSchema.optional(),
    lastName: NameSchema.optional(),
    /** Accepts national/local/international input; stored canonical E.164. */
    phone: EthiopianPhoneSchema.nullish(),
    jobTitle: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
export type TenantProfileUpdate = z.infer<typeof TenantProfileUpdateSchema>;

export const TenantProfileSchema = z.object({
  accountId: z.string().ulid(),
  email: z.string().email(),
  firstName: NameSchema.nullable(),
  middleName: NameSchema.nullable(),
  lastName: NameSchema.nullable(),
  /** Canonical E.164 when set. */
  phone: z
    .string()
    .regex(/^\+251[79]\d{8}$/)
    .nullable(),
  jobTitle: z.string().max(80).nullable(),
  /** Computed display name; falls back to email when no names are set. */
  displayName: z.string().max(200),
  roles: z.array(z.object({ code: z.string(), name: z.string() })).max(20),
  lastLoginAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime().nullable(),
});
export type TenantProfile = z.infer<typeof TenantProfileSchema>;

export const TenantProfileResponseSchema = z.object({
  profile: TenantProfileSchema,
});
export type TenantProfileResponse = z.infer<typeof TenantProfileResponseSchema>;
