import { z } from 'zod';

import { getStoredAccessToken } from '../auth/session-storage';
import { validateResponseContract } from '../contracts';
import { API_BASE_URL } from './config';
import { createCorrelationId } from './correlation';
import { ApiError, normalizeApiError } from './errors';

export type ApiAuthMode = 'required' | 'optional' | 'none';
export type ApiUnauthorizedHandler = (error: ApiError) => void;

const unauthorizedHandlers = new Set<ApiUnauthorizedHandler>();

export function addApiUnauthorizedHandler(handler: ApiUnauthorizedHandler): () => void {
  unauthorizedHandlers.add(handler);
  return () => unauthorizedHandlers.delete(handler);
}

function notifyUnauthorized(error: ApiError): void {
  for (const handler of unauthorizedHandlers) {
    try {
      handler(error);
    } catch {
      continue;
    }
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  accessToken?: string | null;
  auth?: ApiAuthMode;
}

export type ContractedApiRequestOptions<T> = ApiRequestOptions & {
  schema: z.ZodType<T>;
};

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

async function fetchJson<T>(
  path: string,
  options: ApiRequestOptions,
  schema: z.ZodType<T>,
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
    const error = new ApiError({
      status: 0,
      code: 'AUTH_TOKEN_MISSING',
      message: 'An authenticated API request was attempted without an access token.',
      correlationId,
    });
    notifyUnauthorized(error);
    throw error;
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
    const error = new ApiError({
      status: response.status,
      code: errorCodeFromPayload(payload, response.status),
      message: errorMessageFromPayload(payload, response.statusText || 'Request failed'),
      correlationId: echoedCorrelationId,
      details: payload,
    });
    if (response.status === 401 && auth !== 'none') notifyUnauthorized(error);
    throw error;
  }

  let payload: unknown;
  if (response.status === 204) {
    payload = undefined;
  } else {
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
  }

  return validateResponseContract(schema, payload, {
    method,
    path,
    correlationId: echoedCorrelationId,
  });
}

export const apiClient = {
  get: <T>(path: string, options: ContractedApiRequestOptions<T>) =>
    fetchJson<T>(path, { ...options, method: 'GET' }, options.schema),
  post: <T>(path: string, body: unknown, options: ContractedApiRequestOptions<T>) =>
    fetchJson<T>(path, { ...options, method: 'POST', body }, options.schema),
  patch: <T>(path: string, body: unknown, options: ContractedApiRequestOptions<T>) =>
    fetchJson<T>(path, { ...options, method: 'PATCH', body }, options.schema),
  put: <T>(path: string, body: unknown, options: ContractedApiRequestOptions<T>) =>
    fetchJson<T>(path, { ...options, method: 'PUT', body }, options.schema),
  delete: (path: string, options: ApiRequestOptions = {}) =>
    fetchJson<undefined>(path, { ...options, method: 'DELETE' }, z.undefined()),
};
