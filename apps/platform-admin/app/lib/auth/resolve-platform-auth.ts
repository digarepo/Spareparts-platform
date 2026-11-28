import { API_BASE_URL } from './api-base';
import { PlatformAuthValidationResponseSchema } from './auth-validation.schema';
import { clearStoredAuthTokens, getStoredAccessToken } from './session-storage';
import type { AdminAuthState } from './types';

function createCorrelationId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
}

export async function resolvePlatformAuth(signal?: AbortSignal): Promise<AdminAuthState> {
  const accessToken = getStoredAccessToken();
  if (!accessToken) return { status: 'unauthenticated' };

  const correlationId = createCorrelationId();

  try {
    const response = await fetch(`${API_BASE_URL}/auth/validate`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
        'x-correlation-id': correlationId,
      },
      signal,
    });

    const echoedCorrelationId = response.headers.get('x-correlation-id') ?? correlationId;

    if (response.status === 401) {
      clearStoredAuthTokens();
      return { status: 'unauthenticated' };
    }

    if (!response.ok) {
      return {
        status: 'unavailable',
        reason: `auth-validation-http-${response.status}`,
        correlationId: echoedCorrelationId,
      };
    }

    const payload: unknown = await response.json();
    const parsed = PlatformAuthValidationResponseSchema.safeParse(payload);
    if (!parsed.success || !parsed.data.valid || !parsed.data.user) {
      return {
        status: 'unavailable',
        reason: 'auth-validation-contract-mismatch',
        correlationId: echoedCorrelationId,
      };
    }

    return {
      status: 'authenticated',
      user: {
        identityId: parsed.data.user.identityId,
        accountId: parsed.data.user.accountId,
        scope: parsed.data.user.scope,
        tenantId: parsed.data.user.tenantId,
        roles: parsed.data.user.roles ?? [],
        permissions: parsed.data.user.permissions ?? [],
      },
    };
  } catch (error) {
    if (signal?.aborted) return { status: 'unavailable', reason: 'auth-validation-aborted' };
    return {
      status: 'unavailable',
      reason: error instanceof TypeError ? 'auth-api-unreachable' : 'auth-validation-failed',
      correlationId,
    };
  }
}
