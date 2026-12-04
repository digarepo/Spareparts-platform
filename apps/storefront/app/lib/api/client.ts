import type { z } from 'zod';

import {
  deactivateCustomerAccessToken,
  getActiveCustomerAccessToken,
} from '../auth/session-storage';
import { API_BASE_URL } from './config';
import { ApiError, ContractValidationError, normalizeApiError } from './errors';

/**
 * Storefront API client.
 *
 * @remarks
 * - Attaches `x-correlation-id` to every request and echoes it in errors.
 * - Actor headers follow the API trust boundary (`x-actor-kind`, `x-scope`,
 *   `x-tenant-id`); auth token is attached only when a customer is signed in.
 * - Responses are validated against Zod view schemas at the boundary;
 *   validation failures throw {@link ContractValidationError} so callers can
 *   render an explicit degraded state instead of fabricating data.
 */

export type ActorKind = 'anonymous' | 'public' | 'customer' | 'tenant' | 'platform';
export type AuthRecoveryOutcome = 'refreshed' | 'cleared' | 'unavailable';

type UnauthorizedRecoveryHandler = () => Promise<AuthRecoveryOutcome>;

let unauthorizedRecoveryHandler: UnauthorizedRecoveryHandler | null = null;

export function setApiUnauthorizedRecoveryHandler(
  handler: UnauthorizedRecoveryHandler | null,
): () => void {
  unauthorizedRecoveryHandler = handler;
  return () => {
    if (unauthorizedRecoveryHandler === handler) unauthorizedRecoveryHandler = null;
  };
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  tenantId?: string;
  accessToken?: string | null;
  actorKind?: ActorKind;
  userId?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  disableAuthRecovery?: boolean;
}

function createCorrelationId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
}

async function request<T>(
  path: string,
  options: RequestOptions,
  schema?: z.ZodType<T>,
): Promise<T> {
  const correlationId = createCorrelationId();
  const token =
    options.accessToken !== undefined ? options.accessToken : getActiveCustomerAccessToken();

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'x-correlation-id': correlationId,
    'x-actor-kind': options.actorKind ?? (token ? 'customer' : 'anonymous'),
    'x-scope': 'customer',
    ...options.headers,
  };

  if (options.tenantId) headers['x-tenant-id'] = options.tenantId;
  if (options.userId) headers['x-user-id'] = options.userId;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (error) {
    throw normalizeApiError(error, undefined, correlationId);
  }

  const echoedCorrelationId = response.headers.get('x-correlation-id') ?? correlationId;

  if (!response.ok) {
    let code = `HTTP_${response.status}`;
    let message = response.statusText || 'Request failed';
    let details: unknown;

    try {
      const payload = await response.json();
      if (payload && typeof payload === 'object') {
        const p = payload as Record<string, unknown>;
        const nested =
          p.error && typeof p.error === 'object' ? (p.error as Record<string, unknown>) : p;
        if (typeof nested.code === 'string') code = nested.code;
        if (typeof nested.message === 'string') message = nested.message;
        else if (Array.isArray(nested.message)) message = nested.message.join(', ');
        if ('details' in nested) details = nested.details;
      }
    } catch {
      // non-JSON error body — keep defaults
    }

    const error = new ApiError({
      status: response.status,
      code,
      message,
      correlationId: echoedCorrelationId,
      details,
    });

    if (
      response.status === 401 &&
      token &&
      !options.disableAuthRecovery &&
      !path.startsWith('/auth/') &&
      unauthorizedRecoveryHandler
    ) {
      deactivateCustomerAccessToken(token ?? undefined);
      let outcome: AuthRecoveryOutcome;
      try {
        outcome = await unauthorizedRecoveryHandler();
      } catch {
        outcome = 'unavailable';
      }

      if (outcome !== 'unavailable') {
        const retryOptions: RequestOptions = {
          ...options,
          accessToken: outcome === 'refreshed' ? undefined : null,
          disableAuthRecovery: true,
        };
        if (!options.actorKind) {
          retryOptions.actorKind = outcome === 'refreshed' ? 'customer' : 'anonymous';
        }
        return request<T>(path, retryOptions, schema);
      }
    }

    throw error;
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const data: unknown = await response.json();

  if (!schema) return data as T;

  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new ContractValidationError(
      `Unexpected response shape from ${options.method ?? 'GET'} ${path}`,
      echoedCorrelationId,
    );
  }
  return parsed.data;
}

export const api = {
  get: <T>(path: string, options: RequestOptions = {}, schema?: z.ZodType<T>) =>
    request<T>(path, { ...options, method: 'GET' }, schema),
  post: <T>(path: string, body?: unknown, options: RequestOptions = {}, schema?: z.ZodType<T>) =>
    request<T>(path, { ...options, method: 'POST', body }, schema),
  patch: <T>(path: string, body?: unknown, options: RequestOptions = {}, schema?: z.ZodType<T>) =>
    request<T>(path, { ...options, method: 'PATCH', body }, schema),
  put: <T>(path: string, body?: unknown, options: RequestOptions = {}, schema?: z.ZodType<T>) =>
    request<T>(path, { ...options, method: 'PUT', body }, schema),
  delete: <T>(path: string, options: RequestOptions = {}) =>
    request<T>(path, { ...options, method: 'DELETE' }),
};
