/**
 * Resolves locally stored credentials into safe administrative authentication state.
 *
 * @remarks
 * - **Scope:** merchant-dashboard client authentication.
 * - **Authority:** backend `/auth/validate` and `/auth/refresh` responses, except for the explicit development-only UI preview sentinel.
 * - **Invariants:** invalid, uncertain, or malformed authentication state fails closed and never fabricates access.
 */

import { AuthResponseSchema } from '@spareparts/contracts/iam';

import { apiClient, ApiError, ContractValidationError } from '../api';
import { PlatformAuthValidationResponseSchema } from '../contracts';
import { createAdminDevPreviewAuthState, isAdminDevPreviewAccessToken } from './dev-preview-auth';
import {
  clearStoredAuthTokens,
  getStoredAccessToken,
  getStoredRefreshToken,
  storeAuthTokens,
} from './session-storage';
import type { MerchantAuthState } from './types';

async function validateAccessToken(
  accessToken: string,
  signal?: AbortSignal,
): Promise<MerchantAuthState> {
  const payload = await apiClient.get('/auth/validate', {
    signal,
    accessToken,
    auth: 'none',
    schema: PlatformAuthValidationResponseSchema,
  });

  if (!payload.valid) {
    clearStoredAuthTokens();
    return { status: 'unauthenticated' };
  }

  if (!payload.user) {
    return {
      status: 'unavailable',
      reason: 'auth-validation-contract-mismatch',
    };
  }

  return {
    status: 'authenticated',
    user: {
      identityId: payload.user.identityId,
      accountId: payload.user.accountId,
      scope: payload.user.scope,
      tenantId: payload.user.tenantId,
      roles: payload.user.roles ?? [],
      permissions: payload.user.permissions ?? [],
      mustChangePassword: payload.user.mustChangePassword ?? false,
      mustEnrollMfa: payload.user.mustEnrollMfa ?? false,
      mustCompleteProfile: payload.user.mustCompleteProfile ?? false,
    },
  };
}

type RefreshResolution =
  | { status: 'refreshed'; accessToken: string }
  | { status: 'unauthenticated' }
  | { status: 'unavailable'; reason: string; correlationId?: string };

async function refreshStoredSession(signal?: AbortSignal): Promise<RefreshResolution> {
  const refreshToken = getStoredRefreshToken();
  if (!refreshToken) {
    clearStoredAuthTokens();
    return { status: 'unauthenticated' };
  }

  try {
    const response = await apiClient.post(
      '/auth/refresh',
      { refreshToken },
      { signal, auth: 'none', schema: AuthResponseSchema },
    );
    storeAuthTokens({
      accessToken: response.accessToken,
      refreshToken: response.refreshToken,
    });
    return { status: 'refreshed', accessToken: response.accessToken };
  } catch (error) {
    if (error instanceof ContractValidationError) {
      return {
        status: 'unavailable',
        reason: 'auth-refresh-contract-mismatch',
        correlationId: error.correlationId,
      };
    }

    if (error instanceof ApiError) {
      if (error.isUnauthorized || error.isForbidden) {
        clearStoredAuthTokens();
        return { status: 'unauthenticated' };
      }
      if (error.code === 'REQUEST_ABORTED') {
        return { status: 'unavailable', reason: 'auth-refresh-aborted' };
      }
      return {
        status: 'unavailable',
        reason:
          error.code === 'NETWORK_ERROR'
            ? 'auth-refresh-unreachable'
            : error.status > 0
              ? `auth-refresh-http-${error.status}`
              : 'auth-refresh-failed',
        correlationId: error.correlationId,
      };
    }

    return { status: 'unavailable', reason: 'auth-refresh-failed' };
  }
}

function unavailableFromValidationError(error: unknown): MerchantAuthState {
  if (error instanceof ContractValidationError) {
    return {
      status: 'unavailable',
      reason: 'auth-validation-contract-mismatch',
      correlationId: error.correlationId,
    };
  }

  if (error instanceof ApiError) {
    if (error.isUnauthorized) {
      clearStoredAuthTokens();
      return { status: 'unauthenticated' };
    }

    if (error.code === 'REQUEST_ABORTED') {
      return { status: 'unavailable', reason: 'auth-validation-aborted' };
    }

    return {
      status: 'unavailable',
      reason:
        error.code === 'NETWORK_ERROR'
          ? 'auth-api-unreachable'
          : error.status > 0
            ? `auth-validation-http-${error.status}`
            : 'auth-validation-failed',
      correlationId: error.correlationId,
    };
  }

  return { status: 'unavailable', reason: 'auth-validation-failed' };
}

/**
 * Resolves the current administrative authentication state.
 *
 * @param signal - Optional abort signal for the backend validation request.
 * @returns Authenticated user state or a safe unauthenticated/unavailable state.
 *
 * @remarks
 * In development builds only, the explicit preview sentinel returns a mock platform identity
 * before backend validation so visual review still exercises the normal guard path.
 */
export async function resolveMerchantAuth(signal?: AbortSignal): Promise<MerchantAuthState> {
  const accessToken = getStoredAccessToken();
  if (!accessToken) return { status: 'unauthenticated' };
  if (isAdminDevPreviewAccessToken(accessToken)) return createAdminDevPreviewAuthState();

  try {
    return await validateAccessToken(accessToken, signal);
  } catch (error) {
    if (!(error instanceof ApiError) || !error.isUnauthorized) {
      return unavailableFromValidationError(error);
    }

    const refreshed = await refreshStoredSession(signal);
    if (refreshed.status !== 'refreshed') {
      return refreshed.status === 'unauthenticated' ? { status: 'unauthenticated' } : refreshed;
    }

    try {
      return await validateAccessToken(refreshed.accessToken, signal);
    } catch (validationError) {
      return unavailableFromValidationError(validationError);
    }
  }
}
