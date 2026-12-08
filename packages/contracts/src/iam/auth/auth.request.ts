import { z } from 'zod';
import { ScopeSchema } from '../../scope';
import { EthiopianPhoneSchema } from '../../checkout/value-objects';

/**
 * Authentication request contracts.
 *
 * @remarks
 *  - **Scope:** platform
 *  - **Authority:** contracts only; no persistence semantics
 *  - **Invariants:** framework-agnostic validation, credential safety
 */

/**
 * Credential transport requested by the client.
 *
 * @remarks
 *  - `bearer` (default): tokens are returned in the response body and the
 *    client presents them through the Authorization header
 *  - `cookie`: the server issues HttpOnly session cookies instead of body
 *    tokens; only customer-scope browser sessions may use this transport
 */
export const CredentialTransportSchema = z.enum(['bearer', 'cookie']);
export type CredentialTransport = z.infer<typeof CredentialTransportSchema>;

/**
 * Validates a password-based authentication request.
 *
 * @remarks
 *  - Email must be valid format
 *  - Password must be at least 8 characters
 *  - Scope must be explicitly provided
 *  - TenantId required for tenant scope
 *  - `credentialTransport` defaults to bearer when omitted; cookie transport
 *    is only honored for customer-scope authentication
 */
export const PasswordAuthRequestSchema = z.object({
  email: z.email().max(255),
  password: z.string().min(8).max(128),
  scopeCode: ScopeSchema,
  tenantId: z.string().optional(),
  credentialTransport: CredentialTransportSchema.optional(),
});
export type PasswordAuthRequest = z.infer<typeof PasswordAuthRequestSchema>;

/**
 * Validates a customer self-registration request.
 *
 * @remarks
 *  - Extends password authentication with optional initial profile data
 *  - `displayName` is the customer's present-day contact preference, never
 *    an order snapshot; orders keep immutable recipient copies at checkout
 *  - `phone` normalizes to canonical E.164 through the shared Ethiopian
 *    mobile contract; omitting it stays valid because a meaningful share of
 *    buyers will not hand a phone number to an online store
 *  - Both fields are honored for customer-scope registration only; other
 *    scopes reject them rather than silently dropping caller intent
 */
export const CustomerRegisterRequestSchema = PasswordAuthRequestSchema.extend({
  displayName: z.string().trim().min(1).max(120).optional(),
  phone: EthiopianPhoneSchema.optional(),
}).strict();
export type CustomerRegisterRequest = z.infer<typeof CustomerRegisterRequestSchema>;

/**
 * Validates a session refresh request.
 *
 * @remarks
 *  - Bearer-transport clients present `refreshToken` in the body
 *  - Cookie-transport browser sessions present no body token: the server
 *    resolves the credential from the HttpOnly refresh cookie instead
 *  - The server fails closed when neither transport yields a credential;
 *    the optional body field exists for the dual-transport boundary and is
 *    not a relaxation of authentication requirements
 */
export const RefreshTokenRequestSchema = z.object({
  refreshToken: z.string().min(32).max(512).optional(),
  credentialTransport: CredentialTransportSchema.optional(),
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
 *  - Bearer-transport clients present `refreshToken` in the body
 *  - Cookie-transport browser sessions present no body token: the server
 *    resolves the credential from the HttpOnly refresh cookie instead
 *  - Logout stays graceful when no credential resolves at all
 *  - Used for explicit session termination
 */
export const LogoutRequestSchema = z.object({
  refreshToken: z.string().min(32).max(512).optional(),
  sessionId: z.string().optional(),
  logoutAll: z.boolean().default(false),
  credentialTransport: CredentialTransportSchema.optional(),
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

/** Completes customer email verification with the single-use bearer token from email. */
export const EmailVerificationConfirmRequestSchema = z.object({
  token: z.string().trim().min(32).max(512),
});
export type EmailVerificationConfirmRequest = z.infer<typeof EmailVerificationConfirmRequestSchema>;

/** Email-verification completion acknowledgement. */
export const EmailVerificationConfirmResponseSchema = z.object({ verified: z.literal(true) });
export type EmailVerificationConfirmResponse = z.infer<
  typeof EmailVerificationConfirmResponseSchema
>;

/** Authenticated customer verification-resend acknowledgement. */
export const EmailVerificationResendResponseSchema = z.object({
  accepted: z.literal(true),
  emailVerified: z.boolean(),
});
export type EmailVerificationResendResponse = z.infer<typeof EmailVerificationResendResponseSchema>;
