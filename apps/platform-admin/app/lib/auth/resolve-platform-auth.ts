import { apiClient, ApiError, ContractValidationError } from '../api';
import { PlatformAuthValidationResponseSchema } from '../contracts';
import { clearStoredAuthTokens, getStoredAccessToken } from './session-storage';
import type { AdminAuthState } from './types';

export async function resolvePlatformAuth(signal?: AbortSignal): Promise<AdminAuthState> {
  const accessToken = getStoredAccessToken();
  if (!accessToken) return { status: 'unauthenticated' };

  try {
    const payload = await apiClient.get('/auth/validate', {
      signal,
      accessToken,
      auth: 'required',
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
      },
    };
  } catch (error) {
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
}
