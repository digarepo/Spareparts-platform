import { z } from 'zod';
import { EthiopianPhoneSchema } from '../checkout/value-objects';

/**
 * Personal staff profile contracts.
 *
 * @remarks
 * Profile data is self-service: the owner reads and updates only their own
 * record. Roles and account status are read-only echoes of authorization
 * state, never editable through this surface. Email is the sign-in
 * identifier; changing it is a governed action, not profile editing.
 */

const NameSchema = z.string().trim().min(1).max(60);

export const AdminProfileUpdateSchema = z
  .object({
    firstName: NameSchema.optional(),
    middleName: NameSchema.optional(),
    lastName: NameSchema.optional(),
    /** Accepts national/local/international input; stored canonical E.164. */
    phone: EthiopianPhoneSchema.nullish(),
    jobTitle: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
export type AdminProfileUpdate = z.infer<typeof AdminProfileUpdateSchema>;

export const AdminProfileSchema = z.object({
  accountId: z.string().ulid(),
  email: z.string().email(),
  firstName: NameSchema.nullable(),
  middleName: NameSchema.nullable(),
  lastName: NameSchema.nullable(),
  /** Canonical E.164 when set. */
  phone: z.string().regex(/^\+251[79]\d{8}$/).nullable(),
  jobTitle: z.string().max(80).nullable(),
  /** Computed display name; falls back to email when no names are set. */
  displayName: z.string().max(200),
  roles: z.array(z.object({ code: z.string(), name: z.string() })).max(20),
  lastLoginAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime().nullable(),
});
export type AdminProfile = z.infer<typeof AdminProfileSchema>;

export const AdminProfileResponseSchema = z.object({
  profile: AdminProfileSchema,
});
export type AdminProfileResponse = z.infer<typeof AdminProfileResponseSchema>;
