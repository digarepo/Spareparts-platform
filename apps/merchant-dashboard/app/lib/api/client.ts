/**
 * Centralizes authenticated administrative API transport, correlation, and contract validation.
 *
 * @remarks
 * - **Scope:** merchant-dashboard client transport.
 * - **Authority:** backend API responses and validated client request configuration.
 * - **Invariants:** authenticated failures are normalized safely, correlation identifiers are preserved, and response contracts cannot be bypassed.
 */

import { z } from 'zod';

import { isAdminDevPreviewAccessToken } from '../auth/dev-preview-auth';
import { getStoredAccessToken } from '../auth/session-storage';
import { validateResponseContract } from '../contracts';
import { logAdminTelemetry } from '../telemetry';
import { API_BASE_URL } from './config';
import { createCorrelationId } from './correlation';
import { ApiError, normalizeApiError } from './errors';

export type ApiAuthMode = 'required' | 'optional' | 'none';
export type ApiUnauthorizedHandler = (error: ApiError) => void;

const unauthorizedHandlers = new Set<ApiUnauthorizedHandler>();

/**
 * Registers a callback invoked when an authenticated API request becomes unauthorized.
 *
 * @param handler - Callback receiving the normalized unauthorized API error.
 * @returns A cleanup function that unregisters the callback.
 */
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

function reportApiRequestFailure(input: {
  action: string;
  path: string;
  status: number;
  correlationId?: string;
}): void {
  logAdminTelemetry({
    feature: 'api-client',
    action: input.action,
    route: input.path,
    status: input.status,
    correlationId: input.correlationId,
  });
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  accessToken?: string | null;
  auth?: ApiAuthMode;
  /**
   * Explicit non-2xx statuses whose payload is still a valid domain response.
   *
   * @remarks
   * This narrow escape hatch exists for health/readiness boundaries where HTTP 503 is part of
   * the machine-readable degraded-dependency contract. The payload remains contract-validated.
   */
  acceptedErrorStatuses?: readonly number[];
}

export type ContractedApiRequestOptions<T> = ApiRequestOptions & {
  schema: z.ZodType<T>;
};

function errorRecordFromPayload(payload: unknown): Record<string, unknown> | null {
  if (!payload || typeof payload !== 'object') return null;
  const envelopeError = (payload as { error?: unknown }).error;
  if (envelopeError && typeof envelopeError === 'object' && !Array.isArray(envelopeError)) {
    return envelopeError as Record<string, unknown>;
  }
  return payload as Record<string, unknown>;
}

function errorMessageFromPayload(payload: unknown, fallback: string): string {
  const record = errorRecordFromPayload(payload);
  if (!record) return fallback;
  if (typeof record.message === 'string') return record.message;
  if (Array.isArray(record.message)) return record.message.join(', ');
  if (typeof record.error === 'string') return record.error;
  return fallback;
}

function errorCodeFromPayload(payload: unknown, status: number): string {
  const record = errorRecordFromPayload(payload);
  if (record && typeof record.code === 'string') return record.code;
  return `HTTP_${status}`;
}

function errorDetailsFromPayload(payload: unknown): unknown {
  const record = errorRecordFromPayload(payload);
  return record && 'details' in record ? record.details : payload;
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
    reportApiRequestFailure({
      action: 'request-unauthenticated',
      path,
      status: error.status,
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
    const normalizedError = normalizeApiError(error, 'Request failed', correlationId);
    if (normalizedError.code !== 'REQUEST_ABORTED') {
      reportApiRequestFailure({
        action: 'request-failed',
        path,
        status: normalizedError.status,
        correlationId,
      });
    }
    throw normalizedError;
  }

  const echoedCorrelationId = response.headers.get('x-correlation-id') ?? correlationId;

  if (!response.ok && !options.acceptedErrorStatuses?.includes(response.status)) {
    const payload = await parseErrorPayload(response);
    const error = new ApiError({
      status: response.status,
      code: errorCodeFromPayload(payload, response.status),
      message: errorMessageFromPayload(payload, response.statusText || 'Request failed'),
      correlationId: echoedCorrelationId,
      details: errorDetailsFromPayload(payload),
    });
    reportApiRequestFailure({
      action: 'request-failed',
      path,
      status: response.status,
      correlationId: echoedCorrelationId,
    });
    if (response.status === 401 && auth !== 'none' && !isAdminDevPreviewAccessToken(token)) {
      notifyUnauthorized(error);
    }
    throw error;
  }

  let payload: unknown;
  if (response.status === 204) {
    payload = undefined;
  } else {
    try {
      payload = await response.json();
    } catch {
      reportApiRequestFailure({
        action: 'response-invalid',
        path,
        status: response.status,
        correlationId: echoedCorrelationId,
      });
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
  /**
   * Performs a contract-validated GET request.
   *
   * @param path - API path relative to the configured admin API base URL.
   * @param options - Request options including the required response schema.
   * @returns The validated response payload.
   */
  get: <T>(path: string, options: ContractedApiRequestOptions<T>) =>
    fetchJson<T>(path, { ...options, method: 'GET' }, options.schema),
  /**
   * Performs a contract-validated POST request.
   *
   * @param path - API path relative to the configured admin API base URL.
   * @param body - JSON-serializable request body.
   * @param options - Request options including the required response schema.
   * @returns The validated response payload.
   */
  post: <T>(path: string, body: unknown, options: ContractedApiRequestOptions<T>) =>
    fetchJson<T>(path, { ...options, method: 'POST', body }, options.schema),
  /**
   * Performs a contract-validated PATCH request.
   *
   * @param path - API path relative to the configured admin API base URL.
   * @param body - JSON-serializable request body.
   * @param options - Request options including the required response schema.
   * @returns The validated response payload.
   */
  patch: <T>(path: string, body: unknown, options: ContractedApiRequestOptions<T>) =>
    fetchJson<T>(path, { ...options, method: 'PATCH', body }, options.schema),
  /**
   * Performs a contract-validated PUT request.
   *
   * @param path - API path relative to the configured admin API base URL.
   * @param body - JSON-serializable request body.
   * @param options - Request options including the required response schema.
   * @returns The validated response payload.
   */
  put: <T>(path: string, body: unknown, options: ContractedApiRequestOptions<T>) =>
    fetchJson<T>(path, { ...options, method: 'PUT', body }, options.schema),
  /**
   * Performs a contract-validated DELETE request.
   *
   * @param path - API path relative to the configured admin API base URL.
   * @param options - Request options.
   * @returns No content after contract validation succeeds.
   */
  delete: <T = undefined>(
    path: string,
    options: ApiRequestOptions & { schema?: z.ZodType<T> } = {},
  ) =>
    fetchJson<T | undefined>(
      path,
      { ...options, method: 'DELETE' },
      (options.schema ?? z.undefined()) as z.ZodType<T | undefined>,
    ),
};
