import { z } from 'zod';
import { ScopeSchema } from '../../scope';

/**
 * Authentication request contracts.
 *
 * @remarks
 *  - **Scope:** platform
 *  - **Authority:** contracts only; no persistence semantics
 *  - **Invariants:** framework-agnostic validation, credential safety
 */

/**
 * Validates a password-based authentication request.
 *
 * @remarks
 *  - Email must be valid format
 *  - Password must be at least 8 characters
 *  - Scope must be explicitly provided
 *  - TenantId required for tenant scope
 */
export const PasswordAuthRequestSchema = z.object({
  email: z.email().max(255),
  password: z.string().min(8).max(128),
  scopeCode: ScopeSchema,
  tenantId: z.string().optional(),
});
export type PasswordAuthRequest = z.infer<typeof PasswordAuthRequestSchema>;

/**
 * Validates a session refresh request.
 *
 * @remarks
 *  - Refresh token must be valid format
 *  - Used to extend active sessions
 *  - Generates new session tokens
 */
export const RefreshTokenRequestSchema = z.object({
  refreshToken: z.string().min(32).max(512),
});
export type RefreshTokenRequest = z.infer<typeof RefreshTokenRequestSchema>;

/**
 * Completes a password-authenticated sign-in protected by MFA.
 *
 * @remarks
 *  - `mfaTicket` is the short-lived challenge token returned by login
 *  - `code` is a 6-digit authenticator code or a single-use recovery code
 *  - The ticket binds the code to an already password-verified attempt
 */
export const MfaVerifyRequestSchema = z.object({
  mfaTicket: z.string().min(32).max(2048),
  code: z.string().min(6).max(32),
});
export type MfaVerifyRequest = z.infer<typeof MfaVerifyRequestSchema>;

/**
 * Validates a logout request.
 *
 * @remarks
 *  - Refresh token for session revocation
 *  - Can also support session-specific logout
 *  - Used for explicit session termination
 */
export const LogoutRequestSchema = z.object({
  refreshToken: z.string().min(32).max(512),
  sessionId: z.string().optional(),
  logoutAll: z.boolean().default(false),
});
export type LogoutRequest = z.infer<typeof LogoutRequestSchema>;

/**
 * Validates an authenticated password-change request.
 *
 * @remarks
 *  - Requires the current password for re-authentication (step-up)
 *  - New password must satisfy the same length policy as sign-in
 *  - Server-side checks reject reuse of previous password hashes
 */
export const ChangePasswordRequestSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: z.string().min(8).max(128),
  })
  .strict();
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;

/**
 * Minimal response confirming a password change.
 */
export const ChangePasswordResponseSchema = z.object({
  success: z.literal(true),
});
export type ChangePasswordResponse = z.infer<typeof ChangePasswordResponseSchema>;

/**
 * Validates a staff invitation acceptance.
 *
 * @remarks
 * The raw token is the bearer secret issued to the invitee; the server stores
 * only its SHA-256 hash. The password is the invitee's chosen credential and
 * satisfies the same length policy as sign-in.
 */
export const InviteAcceptRequestSchema = z.object({
  token: z.string().trim().min(32).max(512),
  password: z.string().min(8).max(128),
});
export type InviteAcceptRequest = z.infer<typeof InviteAcceptRequestSchema>;

/**
 * Validates a merchant tenant self-registration request.
 *
 * @remarks
 *  - Creates a Tenant in `pending` lifecycle status plus the owner's
 *    tenant-scoped account in one atomic bootstrap write
 *  - No session is issued: access begins only after platform approval
 *  - `tenantName` is the public store display name; legal identity is
 *    declared later through compliance settings
 */
export const TenantRegistrationRequestSchema = z.object({
  tenantName: z.string().trim().min(2).max(120),
  email: z.email().max(255),
  password: z.string().min(8).max(128),
});
export type TenantRegistrationRequest = z.infer<typeof TenantRegistrationRequestSchema>;

/** Completes a password reset with the single-use bearer token from email. */
export const PasswordResetConfirmRequestSchema = z.object({
  token: z.string().trim().min(32).max(512),
  password: z.string().min(8).max(128),
});
export type PasswordResetConfirmRequest = z.infer<typeof PasswordResetConfirmRequestSchema>;

/** Non-enumerating password-reset request acknowledgement. */
export const PasswordResetRequestResponseSchema = z.object({ accepted: z.literal(true) });
export type PasswordResetRequestResponse = z.infer<typeof PasswordResetRequestResponseSchema>;

/** Password-reset completion acknowledgement. */
export const PasswordResetConfirmResponseSchema = z.object({ success: z.literal(true) });
export type PasswordResetConfirmResponse = z.infer<typeof PasswordResetConfirmResponseSchema>;
