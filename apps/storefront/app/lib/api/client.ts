import type { z } from 'zod';

import { getCustomerCsrfToken, hasActiveCustomerSession } from '../auth/session-storage';
import { API_BASE_URL } from './config';
import { ApiError, ContractValidationError, normalizeApiError } from './errors';

/**
 * Storefront API client (cookie-transport posture).
 *
 * @remarks
 * - Customer authentication rides in HttpOnly cookies: every request is
 *   credentialed (`credentials: 'include'`) and this client never attaches
 *   an Authorization header or touches a token.
 * - Mutations echo the double-submit CSRF token through `x-csrf-token`
 *   whenever one is known; the API fails closed on cookie-authenticated
 *   mutations without it.
 * - Attaches `x-correlation-id` to every request and echoes it in errors.
 * - Actor headers follow the API trust boundary (`x-actor-kind`, `x-scope`);
 *   they are classification metadata only — the server derives identity
 *   exclusively from verified credentials.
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
  actorKind?: ActorKind;
  userId?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  disableAuthRecovery?: boolean;
}

function createCorrelationId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
}

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

async function request<T>(
  path: string,
  options: RequestOptions,
  schema?: z.ZodType<T>,
): Promise<T> {
  const correlationId = createCorrelationId();
  const method = options.method ?? 'GET';
  const sessionActive = hasActiveCustomerSession();

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'x-correlation-id': correlationId,
    'x-actor-kind': options.actorKind ?? (sessionActive ? 'customer' : 'anonymous'),
    'x-scope': 'customer',
    ...options.headers,
  };

  if (options.tenantId) headers['x-tenant-id'] = options.tenantId;
  if (options.userId) headers['x-user-id'] = options.userId;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  // Double-submit CSRF protection: echo the token on every mutation when
  // known. Pre-auth requests without a session simply omit it — the server
  // only enforces the check when session cookies ride along.
  if (MUTATING_METHODS.has(method) && !('x-csrf-token' in headers)) {
    const csrfToken = getCustomerCsrfToken();
    if (csrfToken) headers['x-csrf-token'] = csrfToken;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
      credentials: 'include',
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
      sessionActive &&
      !options.disableAuthRecovery &&
      !path.startsWith('/auth/') &&
      unauthorizedRecoveryHandler
    ) {
      let outcome: AuthRecoveryOutcome;
      try {
        outcome = await unauthorizedRecoveryHandler();
      } catch {
        outcome = 'unavailable';
      }

      if (outcome !== 'unavailable') {
        // The rotated credentials live in the cookie jar already; the retry
        // needs no token handling at all.
        return request<T>(
          path,
          {
            ...options,
            actorKind: options.actorKind ?? (outcome === 'refreshed' ? 'customer' : 'anonymous'),
            disableAuthRecovery: true,
          },
          schema,
        );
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
  delete: <T>(path: string, options: RequestOptions = {}, schema?: z.ZodType<T>) =>
    request<T>(path, { ...options, method: 'DELETE' }, schema),
};
