import type { z } from 'zod';

import { getStoredAccessToken } from '../auth/session-storage';
import { API_BASE_URL } from './config';
import { createCorrelationId } from './correlation';
import { ApiError, ContractValidationError, normalizeApiError } from './errors';

export type ApiAuthMode = 'required' | 'optional' | 'none';

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  accessToken?: string | null;
  auth?: ApiAuthMode;
}

function errorMessageFromPayload(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return fallback;
  const record = payload as Record<string, unknown>;
  if (typeof record.message === 'string') return record.message;
  if (Array.isArray(record.message)) return record.message.join(', ');
  if (typeof record.error === 'string') return record.error;
  return fallback;
}

function errorCodeFromPayload(payload: unknown, status: number): string {
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    if (typeof record.code === 'string') return record.code;
  }
  return `HTTP_${status}`;
}

async function parseErrorPayload(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

export async function fetchJson<T>(
  path: string,
  options: ApiRequestOptions = {},
  schema?: z.ZodType<T>,
): Promise<T> {
  const method = options.method ?? 'GET';
  const auth = options.auth ?? 'optional';
  const correlationId = createCorrelationId();
  const token =
    options.accessToken !== undefined
      ? options.accessToken
      : auth === 'none'
        ? null
        : getStoredAccessToken();

  if (auth === 'required' && !token) {
    throw new ApiError({
      status: 0,
      code: 'AUTH_TOKEN_MISSING',
      message: 'An authenticated API request was attempted without an access token.',
      correlationId,
    });
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'x-correlation-id': correlationId,
    ...options.headers,
  };

  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (error) {
    throw normalizeApiError(error, 'Request failed', correlationId);
  }

  const echoedCorrelationId = response.headers.get('x-correlation-id') ?? correlationId;

  if (!response.ok) {
    const payload = await parseErrorPayload(response);
    throw new ApiError({
      status: response.status,
      code: errorCodeFromPayload(payload, response.status),
      message: errorMessageFromPayload(payload, response.statusText || 'Request failed'),
      correlationId: echoedCorrelationId,
      details: payload,
    });
  }

  if (response.status === 204) return undefined as T;

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ApiError({
      status: response.status,
      code: 'INVALID_JSON_RESPONSE',
      message: 'The API returned a non-JSON response.',
      correlationId: echoedCorrelationId,
    });
  }

  if (!schema) return payload as T;

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new ContractValidationError(
      `Unexpected response shape from ${method} ${path}`,
      echoedCorrelationId,
    );
  }

  return parsed.data;
}

export const apiClient = {
  get: <T>(path: string, options: ApiRequestOptions = {}, schema?: z.ZodType<T>) =>
    fetchJson<T>(path, { ...options, method: 'GET' }, schema),
  post: <T>(path: string, body?: unknown, options: ApiRequestOptions = {}, schema?: z.ZodType<T>) =>
    fetchJson<T>(path, { ...options, method: 'POST', body }, schema),
  patch: <T>(
    path: string,
    body?: unknown,
    options: ApiRequestOptions = {},
    schema?: z.ZodType<T>,
  ) => fetchJson<T>(path, { ...options, method: 'PATCH', body }, schema),
  put: <T>(path: string, body?: unknown, options: ApiRequestOptions = {}, schema?: z.ZodType<T>) =>
    fetchJson<T>(path, { ...options, method: 'PUT', body }, schema),
  delete: <T>(path: string, options: ApiRequestOptions = {}) =>
    fetchJson<undefined>(path, { ...options, method: 'DELETE' }),
};
