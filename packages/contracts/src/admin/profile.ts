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

/** Status echoed inside profile responses. */
export const MfaStatusSchema = z.object({
  enabled: z.boolean(),
  confirmedAt: z.iso.datetime().nullable(),
  recoveryCodesRemaining: z.number().int().min(0).max(100),
});
export type MfaStatus = z.infer<typeof MfaStatusSchema>;

export const AdminProfileSchema = z.object({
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
  /** MFA lifecycle status for the signed-in member. */
  mfa: MfaStatusSchema,
  updatedAt: z.iso.datetime().nullable(),
});
export type AdminProfile = z.infer<typeof AdminProfileSchema>;

export const AdminProfileResponseSchema = z.object({
  profile: AdminProfileSchema,
});
export type AdminProfileResponse = z.infer<typeof AdminProfileResponseSchema>;

/**
 * Self-service MFA (TOTP) lifecycle contracts.
 *
 * @remarks
 * Enrollment is two-step: `start` returns the shared secret once, and
 * `confirm` activates MFA after the owner proves control of the
 * authenticator by supplying a valid code. Recovery codes are returned
 * exactly once at confirmation; the server stores hashes only. Disabling
 * always requires a current authenticator or recovery code.
 */

export const MfaEnrollmentStartResponseSchema = z.object({
  /** Base32 secret shown once for manual authenticator entry. */
  secret: z.string().min(16).max(64),
  /** otpauth:// URI suitable for QR rendering. */
  otpauthUri: z.string().max(512),
});
export type MfaEnrollmentStartResponse = z.infer<typeof MfaEnrollmentStartResponseSchema>;

export const MfaEnrollmentConfirmSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});
export type MfaEnrollmentConfirm = z.infer<typeof MfaEnrollmentConfirmSchema>;

export const MfaEnrollmentConfirmResponseSchema = z.object({
  enabled: z.literal(true),
  /** Plaintext recovery codes returned exactly once. */
  recoveryCodes: z.array(z.string()).min(1).max(20),
});
export type MfaEnrollmentConfirmResponse = z.infer<typeof MfaEnrollmentConfirmResponseSchema>;

export const MfaDisableSchema = z.object({
  /** Current authenticator code or an unused recovery code. */
  code: z.string().trim().min(6).max(32),
});
export type MfaDisable = z.infer<typeof MfaDisableSchema>;

export const MfaStatusResponseSchema = z.object({
  mfa: MfaStatusSchema,
});
export type MfaStatusResponse = z.infer<typeof MfaStatusResponseSchema>;
