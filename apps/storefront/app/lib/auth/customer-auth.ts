import { z } from 'zod';

import {
  AuthResponseSchema,
  LoginResponseSchema,
  PasswordResetConfirmResponseSchema,
  PasswordResetRequestResponseSchema,
  type AuthResponse,
} from '@spareparts/contracts/iam';

import { api, ApiError } from '../api';
import {
  accessTokenExpiryMs,
  activateCustomerAccessToken,
  clearStoredCustomerAuthTokens,
  customerAuthCredentialGeneration,
  getStoredAccessToken,
  getStoredRefreshToken,
  storeCustomerAuthTokens,
} from './session-storage';

const ValidateResponseSchema = z.object({
  valid: z.boolean(),
  user: z
    .object({
      identityId: z.string().min(1),
      accountId: z.string().min(1),
      scope: z.string().min(1),
    })
    .optional(),
});

export interface CustomerSessionProof {
  identityId: string;
  accountId: string;
  accessTokenExpiresAtMs: number | null;
}

export type CustomerAccessValidation =
  | { status: 'valid'; identityId: string; accountId: string }
  | { status: 'invalid' }
  | { status: 'unavailable' };

export type CustomerRefreshResult =
  | { status: 'refreshed'; response: AuthResponse }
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

const preAuthRequestOptions = {
  accessToken: null,
  actorKind: 'anonymous' as const,
  disableAuthRecovery: true,
};

function assertCustomerAuthResponse(response: AuthResponse): AuthResponse {
  if (response.user.scopeCode !== 'customer') throw new CustomerAuthScopeError();
  return response;
}

function proofFromAccessToken(
  accessToken: string,
  user: { identityId: string; accountId: string },
): CustomerSessionProof {
  return {
    identityId: user.identityId,
    accountId: user.accountId,
    accessTokenExpiresAtMs: accessTokenExpiryMs(accessToken),
  };
}

export function persistCustomerAuthResponse(response: AuthResponse): CustomerSessionProof {
  storeCustomerAuthTokens({
    accessToken: response.accessToken,
    refreshToken: response.refreshToken,
  });
  activateCustomerAccessToken(response.accessToken);
  return proofFromAccessToken(response.accessToken, response.user);
}

export async function registerCustomer(email: string, password: string): Promise<AuthResponse> {
  const response = await api.post(
    '/auth/register',
    { email, password, scopeCode: 'customer' },
    preAuthRequestOptions,
    AuthResponseSchema,
  );
  return assertCustomerAuthResponse(response);
}

export async function loginCustomer(email: string, password: string): Promise<AuthResponse> {
  const response = await api.post(
    '/auth/login',
    { email, password, scopeCode: 'customer' },
    preAuthRequestOptions,
    LoginResponseSchema,
  );
  if (!('accessToken' in response)) throw new CustomerMfaRequiredError();
  return assertCustomerAuthResponse(response);
}

export async function inspectCustomerAccessToken(
  token: string,
  signal?: AbortSignal,
): Promise<CustomerAccessValidation> {
  try {
    const result = await api.get(
      '/auth/validate',
      {
        accessToken: token,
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
    };
  } catch (error) {
    if (error instanceof ApiError && (error.isUnauthorized || error.isForbidden)) {
      return { status: 'invalid' };
    }
    return { status: 'unavailable' };
  }
}

export async function validateCustomerAccessToken(token: string): Promise<boolean> {
  return (await inspectCustomerAccessToken(token)).status === 'valid';
}

let refreshInFlight: Promise<CustomerRefreshResult> | null = null;

async function performRefresh(signal?: AbortSignal): Promise<CustomerRefreshResult> {
  const refreshToken = getStoredRefreshToken();
  if (!refreshToken) return { status: 'unauthenticated' };
  const generation = customerAuthCredentialGeneration();

  try {
    const response = await api.post(
      '/auth/refresh',
      { refreshToken },
      { ...preAuthRequestOptions, signal },
      AuthResponseSchema,
    );
    if (response.user.scopeCode !== 'customer') {
      clearStoredCustomerAuthTokens();
      return { status: 'unauthenticated' };
    }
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
      clearStoredCustomerAuthTokens();
      return { status: 'unauthenticated' };
    }
    return { status: 'unavailable' };
  }
}

export function refreshCustomerSession(signal?: AbortSignal): Promise<CustomerRefreshResult> {
  if (!refreshInFlight) {
    refreshInFlight = performRefresh(signal).finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

export async function resolveStoredCustomerSession(
  signal?: AbortSignal,
): Promise<StoredCustomerSessionResolution> {
  const accessToken = getStoredAccessToken();
  const refreshToken = getStoredRefreshToken();

  if (!accessToken && !refreshToken) return { status: 'unauthenticated' };
  if (!accessToken || !refreshToken) {
    clearStoredCustomerAuthTokens();
    return { status: 'unauthenticated' };
  }

  const expiryMs = accessTokenExpiryMs(accessToken);
  const refreshWindowMs = 30_000;
  const shouldRefreshFirst = expiryMs !== null && expiryMs - Date.now() <= refreshWindowMs;

  if (!shouldRefreshFirst) {
    const inspection = await inspectCustomerAccessToken(accessToken, signal);
    if (inspection.status === 'valid') {
      activateCustomerAccessToken(accessToken);
      return {
        status: 'authenticated',
        proof: proofFromAccessToken(accessToken, inspection),
      };
    }
  }

  const refreshed = await refreshCustomerSession(signal);
  if (refreshed.status === 'refreshed') {
    return {
      status: 'authenticated',
      proof: proofFromAccessToken(refreshed.response.accessToken, refreshed.response.user),
    };
  }
  if (refreshed.status === 'unavailable') return { status: 'unavailable' };
  return { status: 'unauthenticated' };
}

export async function logoutCustomer(refreshToken: string): Promise<void> {
  try {
    await api.post('/auth/logout', { refreshToken, logoutAll: false }, preAuthRequestOptions);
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
