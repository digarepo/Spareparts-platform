import { z } from 'zod';
import { IdentityIdSchema, AccountIdSchema, SessionIdSchema } from '../shared/iam.identifiers';
import { ScopeSchema } from '../../scope';

/**
 * Authentication response contracts.
 *
 * @remarks
 *  - **Scope:** platform
 *  - **Authority:** contracts only; no persistence semantics
 *  - **Invariants:** framework-agnostic validation, token security
 */

/**
 * Authentication success response.
 *
 * @remarks
 *  - Contains session tokens for API access
 *  - Includes user context for client applications
 *  - Tokens have explicit expiration
 *  - Never contains sensitive credential data
 */
export const AuthResponseSchema = z.object({
  accessToken: z.string().min(32).max(512),
  refreshToken: z.string().min(32).max(512),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().positive(),
  refreshExpires: z.number().positive(),
  user: z.object({
    identityId: IdentityIdSchema,
    accountId: AccountIdSchema,
    sessionId: SessionIdSchema,
    scopeCode: ScopeSchema,
    tenantId: z.string().optional(),
    /** True when the credential must be replaced before normal use. */
    mustChangePassword: z.boolean().optional(),
    /** True when an action-capable account has not enrolled in MFA yet. */
    mustEnrollMfa: z.boolean().optional(),
    /** True once the identity's email address has been verified. */
    emailVerified: z.boolean().optional(),
  }),
});
export type AuthResponse = z.infer<typeof AuthResponseSchema>;

/**
 * Authentication success response for cookie-transport customer sessions.
 *
 * @remarks
 *  - Never carries access or refresh tokens: the credentials live in
 *    HttpOnly cookies that JavaScript cannot read
 *  - `accessTokenExpiresAt` is non-secret expiry metadata (epoch
 *    milliseconds) so browser clients can schedule proactive refresh
 *    without decoding tokens
 *  - `csrfToken` is the double-submit value the browser echoes through the
 *    `x-csrf-token` header on cookie-authenticated mutations; it is not a
 *    session credential
 *  - Only customer-scope sessions may use this transport
 */
export const CookieAuthResponseSchema = z.object({
  credentialTransport: z.literal('cookie'),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().positive(),
  refreshExpires: z.number().positive(),
  /** Epoch milliseconds when the cookie-held access credential expires. */
  accessTokenExpiresAt: z.number().int().positive(),
  /** Double-submit CSRF token echoed as `x-csrf-token` on mutations. */
  csrfToken: z.string().min(32).max(128),
  user: z.object({
    identityId: IdentityIdSchema,
    accountId: AccountIdSchema,
    sessionId: SessionIdSchema,
    scopeCode: ScopeSchema,
    tenantId: z.string().optional(),
    mustChangePassword: z.boolean().optional(),
    mustEnrollMfa: z.boolean().optional(),
    emailVerified: z.boolean().optional(),
  }),
});
export type CookieAuthResponse = z.infer<typeof CookieAuthResponseSchema>;

/**
 * Session refresh response.
 *
 * @remarks
 *  - Contains new session tokens
 *  - Extends existing session validity
 *  - Same structure as initial auth response
 */
export const RefreshTokenResponseSchema = AuthResponseSchema;
export type RefreshTokenResponse = z.infer<typeof RefreshTokenResponseSchema>;

/** Any successful credential issuance, regardless of transport. */
export const TransportAwareAuthResponseSchema = z.union([
  AuthResponseSchema,
  CookieAuthResponseSchema,
]);
export type TransportAwareAuthResponse = z.infer<typeof TransportAwareAuthResponseSchema>;

/**
 * MFA challenge response returned by login when a second factor is required.
 *
 * @remarks
 *  - The password was verified; no session tokens are issued yet
 *  - `mfaTicket` is a short-lived signed challenge bound to this attempt
 *  - The client completes sign-in via POST /auth/mfa/verify
 */
export const MfaChallengeResponseSchema = z.object({
  mfaRequired: z.literal(true),
  mfaTicket: z.string().min(32).max(2048),
  expiresIn: z.number().positive(),
});
export type MfaChallengeResponse = z.infer<typeof MfaChallengeResponseSchema>;

/** Login resolves to a full session (either transport) or an MFA challenge. */
export const LoginResponseSchema = z.union([
  AuthResponseSchema,
  CookieAuthResponseSchema,
  MfaChallengeResponseSchema,
]);
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

/**
 * Logout response.
 *
 * @remarks
 *  - Confirms successful session termination
 *  - Minimal response for security
 */
export const LogoutResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
});
export type LogoutResponse = z.infer<typeof LogoutResponseSchema>;

/**
 * Invitation acceptance response.
 *
 * @remarks
 * Confirms the invitee's credential was set; the client then signs in
 * normally. Never echoes the token or any credential material.
 */
export const InviteAcceptResponseSchema = z.object({
  accepted: z.literal(true),
});
export type InviteAcceptResponse = z.infer<typeof InviteAcceptResponseSchema>;

/**
 * Merchant tenant self-registration result.
 *
 * @remarks
 *  - No tokens: the tenant is `pending` and cannot sign in to operate until
 *    the platform approves onboarding; the response carries only what the
 *    registration confirmation screen needs
 */
export const TenantRegistrationResponseSchema = z.object({
  tenantId: z.string().min(1),
  tenantName: z.string().min(1),
  status: z.literal('pending'),
});
export type TenantRegistrationResponse = z.infer<typeof TenantRegistrationResponseSchema>;
