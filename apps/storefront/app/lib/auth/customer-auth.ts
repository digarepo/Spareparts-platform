import { z } from 'zod';

import {
  CookieAuthResponseSchema,
  EmailVerificationConfirmResponseSchema,
  EmailVerificationResendResponseSchema,
  MfaChallengeResponseSchema,
  PasswordResetConfirmResponseSchema,
  PasswordResetRequestResponseSchema,
  type CookieAuthResponse,
} from '@spareparts/contracts/iam';

import { api, ApiError } from '../api';
import {
  clearCustomerSessionState,
  customerAuthCredentialGeneration,
  customerSessionCookiesPresent,
  noteCustomerSession,
} from './session-storage';

/**
 * Customer authentication client (cookie transport).
 *
 * @remarks
 * - Every session-establishing call requests `credentialTransport: 'cookie'`.
 *   Credentials live in HttpOnly cookies; this module only ever handles
 *   non-secret metadata (expiry instants, CSRF token, identity labels).
 * - A response that arrives in the bearer shape despite the cookie request
 *   is a transport confusion and fails closed: nothing is persisted and the
 *   session is not established.
 */

const ValidateResponseSchema = z.object({
  valid: z.boolean(),
  accessTokenExpiresAt: z.number().int().positive().optional(),
  user: z
    .object({
      identityId: z.string().min(1),
      accountId: z.string().min(1),
      scope: z.string().min(1),
      emailVerified: z.boolean().optional(),
      email: z.string().min(1).optional(),
    })
    .optional(),
});

/** Login in the cookie posture resolves to a cookie session or an MFA challenge. */
const CookieLoginResponseSchema = z.union([CookieAuthResponseSchema, MfaChallengeResponseSchema]);

export interface CustomerSessionProof {
  identityId: string;
  accountId: string;
  accessTokenExpiresAtMs: number | null;
  emailVerified?: boolean;
  email?: string;
}

export type CustomerAccessValidation =
  | {
      status: 'valid';
      identityId: string;
      accountId: string;
      emailVerified?: boolean;
      email?: string;
    }
  | { status: 'invalid' }
  | { status: 'unavailable' };

export type CustomerRefreshResult =
  | { status: 'refreshed'; response: CookieAuthResponse }
  | { status: 'unauthenticated' }
  | { status: 'unavailable' };

export type StoredCustomerSessionResolution =
  | { status: 'authenticated'; proof: CustomerSessionProof }
  | { status: 'unauthenticated' }
  | { status: 'unavailable' };

export class CustomerMfaRequiredError extends Error {
  constructor() {
    super('This account requires additional verification.');
    this.name = 'CustomerMfaRequiredError';
  }
}

export class CustomerAuthScopeError extends Error {
  constructor() {
    super('The authenticated session is not customer-scoped.');
    this.name = 'CustomerAuthScopeError';
  }
}

/** A cookie-transport response arriving in bearer shape is transport confusion. */
export class CustomerTransportError extends Error {
  constructor() {
    super('The authentication response did not honor the cookie credential transport.');
    this.name = 'CustomerTransportError';
  }
}

const preAuthRequestOptions = {
  actorKind: 'anonymous' as const,
  disableAuthRecovery: true,
};

function assertCustomerCookieResponse(response: CookieAuthResponse): CookieAuthResponse {
  if (response.user.scopeCode !== 'customer') throw new CustomerAuthScopeError();
  return response;
}

function proofFromCookieResponse(response: CookieAuthResponse): CustomerSessionProof {
  return {
    identityId: response.user.identityId,
    accountId: response.user.accountId,
    accessTokenExpiresAtMs: response.accessTokenExpiresAt,
    emailVerified: response.user.emailVerified,
  };
}

/**
 * Establishes local non-secret session state from a cookie-transport
 * authentication response.
 */
export function persistCustomerAuthResponse(response: CookieAuthResponse): CustomerSessionProof {
  noteCustomerSession({
    accessTokenExpiresAtMs: response.accessTokenExpiresAt,
    csrfToken: response.csrfToken,
  });
  return proofFromCookieResponse(response);
}

export async function registerCustomer(
  email: string,
  password: string,
  profile?: { displayName?: string; phone?: string },
): Promise<CookieAuthResponse> {
  const response = await api.post(
    '/auth/register',
    {
      email,
      password,
      scopeCode: 'customer',
      credentialTransport: 'cookie',
      ...(profile?.displayName ? { displayName: profile.displayName } : {}),
      ...(profile?.phone ? { phone: profile.phone } : {}),
    },
    preAuthRequestOptions,
    CookieAuthResponseSchema,
  );
  return assertCustomerCookieResponse(response);
}

export async function loginCustomer(email: string, password: string): Promise<CookieAuthResponse> {
  const response = await api.post(
    '/auth/login',
    { email, password, scopeCode: 'customer', credentialTransport: 'cookie' },
    preAuthRequestOptions,
    CookieLoginResponseSchema,
  );
  if ('mfaRequired' in response) throw new CustomerMfaRequiredError();
  return assertCustomerCookieResponse(response);
}

/**
 * Validates the cookie-held session with the server.
 *
 * @remarks Validation is transport-agnostic server-side; the browser never
 * presents a bearer token, so the cookies are the only possible authority.
 */
export async function inspectCustomerSession(
  signal?: AbortSignal,
): Promise<CustomerAccessValidation & { accessTokenExpiresAtMs?: number }> {
  try {
    const result = await api.get(
      '/auth/validate',
      {
        actorKind: 'customer',
        disableAuthRecovery: true,
        signal,
      },
      ValidateResponseSchema,
    );
    if (!result.valid || result.user?.scope !== 'customer') return { status: 'invalid' };
    return {
      status: 'valid',
      identityId: result.user.identityId,
      accountId: result.user.accountId,
      emailVerified: result.user.emailVerified,
      ...(result.user.email ? { email: result.user.email } : {}),
      ...(result.accessTokenExpiresAt !== undefined
        ? { accessTokenExpiresAtMs: result.accessTokenExpiresAt }
        : {}),
    };
  } catch (error) {
    if (error instanceof ApiError && (error.isUnauthorized || error.isForbidden)) {
      return { status: 'invalid' };
    }
    return { status: 'unavailable' };
  }
}

let refreshInFlight: Promise<CustomerRefreshResult> | null = null;

async function performRefresh(signal?: AbortSignal): Promise<CustomerRefreshResult> {
  const generation = customerAuthCredentialGeneration();

  try {
    const response = await api.post(
      '/auth/refresh',
      { credentialTransport: 'cookie' },
      { ...preAuthRequestOptions, signal },
      CookieAuthResponseSchema,
    );
    if (response.user.scopeCode !== 'customer') {
      clearCustomerSessionState();
      return { status: 'unauthenticated' };
    }
    // A sign-out that landed while the refresh was in flight wins: the
    // late completion must not resurrect a session the user ended.
    if (generation !== customerAuthCredentialGeneration()) {
      return { status: 'unauthenticated' };
    }
    persistCustomerAuthResponse(response);
    return { status: 'refreshed', response };
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.isUnauthorized || error.isForbidden || error.status === 400)
    ) {
      clearCustomerSessionState();
      return { status: 'unauthenticated' };
    }
    return { status: 'unavailable' };
  }
}

/** Single-flight refresh: concurrent callers share one rotation round trip. */
export function refreshCustomerSession(signal?: AbortSignal): Promise<CustomerRefreshResult> {
  if (!refreshInFlight) {
    refreshInFlight = performRefresh(signal).finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

/**
 * Resolves the customer session after a page load.
 *
 * @remarks
 * - No JavaScript-readable credential exists, so resolution is always a
 *   server round trip — unless the CSRF cookie is absent, which proves no
 *   cookie session exists on this browser and skips the network entirely.
 * - An expired access cookie is normal: resolution falls through to a
 *   single-flight refresh before concluding anything.
 */
export async function resolveCustomerSession(
  signal?: AbortSignal,
): Promise<StoredCustomerSessionResolution> {
  if (!customerSessionCookiesPresent()) return { status: 'unauthenticated' };

  const inspection = await inspectCustomerSession(signal);
  if (inspection.status === 'valid') {
    noteCustomerSession({
      accessTokenExpiresAtMs: inspection.accessTokenExpiresAtMs ?? null,
    });
    return {
      status: 'authenticated',
      proof: {
        identityId: inspection.identityId,
        accountId: inspection.accountId,
        accessTokenExpiresAtMs: inspection.accessTokenExpiresAtMs ?? null,
        emailVerified: inspection.emailVerified,
        ...(inspection.email ? { email: inspection.email } : {}),
      },
    };
  }
  if (inspection.status === 'unavailable') return { status: 'unavailable' };

  const refreshed = await refreshCustomerSession(signal);
  if (refreshed.status === 'refreshed') {
    return {
      status: 'authenticated',
      proof: proofFromCookieResponse(refreshed.response),
    };
  }
  if (refreshed.status === 'unavailable') return { status: 'unavailable' };
  return { status: 'unauthenticated' };
}

/**
 * Ends the session server-side. The server revokes the refresh-token family
 * and expires the cookie jar; local state is cleared by the caller.
 */
export async function logoutCustomer(): Promise<void> {
  try {
    await api.post(
      '/auth/logout',
      { credentialTransport: 'cookie', logoutAll: false },
      preAuthRequestOptions,
    );
  } catch {
    return;
  }
}

export async function requestCustomerPasswordReset(email: string): Promise<{ accepted: true }> {
  return api.post(
    '/auth/password/reset',
    { email },
    preAuthRequestOptions,
    PasswordResetRequestResponseSchema,
  );
}

export async function confirmCustomerPasswordReset(
  token: string,
  password: string,
): Promise<{ success: true }> {
  return api.post(
    '/auth/password/reset/confirm',
    { token, password },
    preAuthRequestOptions,
    PasswordResetConfirmResponseSchema,
  );
}

export async function confirmCustomerEmailVerification(token: string): Promise<{ verified: true }> {
  return api.post(
    '/auth/email/verification/confirm',
    { token },
    preAuthRequestOptions,
    EmailVerificationConfirmResponseSchema,
  );
}

export async function resendCustomerEmailVerification(): Promise<{
  accepted: true;
  emailVerified: boolean;
}> {
  return api.post(
    '/auth/email/verification/resend',
    undefined,
    { actorKind: 'customer' },
    EmailVerificationResendResponseSchema,
  );
}
