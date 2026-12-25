import { z } from 'zod';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient, addApiUnauthorizedHandler } from './client';
import { ApiError, ContractValidationError } from './errors';
import { ADMIN_DEV_PREVIEW_ACCESS_TOKEN } from '../auth/dev-preview-auth';
import { getStoredAccessToken } from '../auth/session-storage';
import { setAdminTelemetryReporter, type MerchantTelemetryEvent } from '../telemetry';

vi.mock('../auth/session-storage', () => ({
  getStoredAccessToken: vi.fn(),
}));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

const OkResponseSchema = z.object({ ok: z.literal(true) });

function jsonResponse(
  body: unknown,
  init: { status?: number; correlationId?: string } = {},
): Response {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (init.correlationId) headers.set('x-correlation-id', init.correlationId);
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers,
  });
}

describe('admin apiClient', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('attaches bearer auth and a generated correlation id', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('token-1');
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));

    await expect(apiClient.get('/auth/validate', { schema: OkResponseSchema })).resolves.toEqual({
      ok: true,
    });

    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = request.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer token-1');
    expect(headers['x-correlation-id']).toEqual(expect.any(String));
  });

  it('omits auth for explicit anonymous requests', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('token-1');
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));

    await apiClient.post(
      '/auth/login',
      { email: 'a@example.com' },
      { auth: 'none', schema: OkResponseSchema },
    );

    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = request.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it('fails before transport when a required token is missing', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue(null);

    await expect(
      apiClient.get('/auth/validate', { auth: 'required', schema: z.unknown() }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      code: 'AUTH_TOKEN_MISSING',
      status: 0,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('notifies the registered auth-loss handler for authenticated 401 responses', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('expired-token');
    const onUnauthorized = vi.fn();
    const cleanupUnauthorizedHandler = addApiUnauthorizedHandler(onUnauthorized);
    fetchMock.mockResolvedValue(
      jsonResponse({ message: 'expired' }, { status: 401, correlationId: 'corr-401' }),
    );

    await expect(apiClient.get('/privileged', { schema: z.unknown() })).rejects.toMatchObject({
      status: 401,
    });

    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).toHaveBeenCalledWith(
      expect.objectContaining({ status: 401, correlationId: 'corr-401' }),
    );
    cleanupUnauthorizedHandler();
  });

  it('does not clear the development preview session for expected unauthenticated API data responses', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue(ADMIN_DEV_PREVIEW_ACCESS_TOKEN);
    const onUnauthorized = vi.fn();
    const cleanupUnauthorizedHandler = addApiUnauthorizedHandler(onUnauthorized);
    fetchMock.mockResolvedValue(
      jsonResponse({ message: 'preview token rejected' }, { status: 401 }),
    );

    await expect(apiClient.get('/privileged', { schema: z.unknown() })).rejects.toMatchObject({
      status: 401,
    });

    expect(onUnauthorized).not.toHaveBeenCalled();
    cleanupUnauthorizedHandler();
  });

  it('notifies the auth-loss handler when a required token is absent', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue(null);
    const onUnauthorized = vi.fn();
    const cleanupUnauthorizedHandler = addApiUnauthorizedHandler(onUnauthorized);

    await expect(
      apiClient.get('/privileged', { auth: 'required', schema: z.unknown() }),
    ).rejects.toMatchObject({ code: 'AUTH_TOKEN_MISSING' });

    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    cleanupUnauthorizedHandler();
  });

  it('does not treat anonymous endpoint 401 responses as platform auth loss', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('token-1');
    const onUnauthorized = vi.fn();
    const cleanupUnauthorizedHandler = addApiUnauthorizedHandler(onUnauthorized);
    fetchMock.mockResolvedValue(jsonResponse({ message: 'bad credentials' }, { status: 401 }));

    await expect(
      apiClient.post('/auth/login', {}, { auth: 'none', schema: z.unknown() }),
    ).rejects.toMatchObject({ status: 401 });

    expect(onUnauthorized).not.toHaveBeenCalled();
    cleanupUnauthorizedHandler();
  });

  it('contract-validates explicitly accepted degraded-status domain payloads', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue(null);
    const readinessSchema = z.object({
      ok: z.boolean(),
      dependencies: z.object({
        postgres: z.enum(['ok', 'unavailable']),
        redis: z.enum(['ok', 'unavailable']),
      }),
    });
    fetchMock.mockResolvedValue(
      jsonResponse(
        { ok: false, dependencies: { postgres: 'unavailable', redis: 'ok' } },
        { status: 503, correlationId: 'corr-health-503' },
      ),
    );

    await expect(
      apiClient.get('/health/ready', {
        schema: readinessSchema,
        auth: 'none',
        acceptedErrorStatuses: [503],
      }),
    ).resolves.toEqual({
      ok: false,
      dependencies: { postgres: 'unavailable', redis: 'ok' },
    });
  });

  it('normalizes backend errors and preserves the response correlation id', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('token-1');
    fetchMock.mockResolvedValue(
      jsonResponse(
        { message: 'Forbidden resource', code: 'FORBIDDEN' },
        { status: 403, correlationId: 'corr-server-1' },
      ),
    );

    const promise = apiClient.get('/platform/secret', { schema: z.unknown() });
    await expect(promise).rejects.toBeInstanceOf(ApiError);
    await expect(promise).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
      message: 'Forbidden resource',
      correlationId: 'corr-server-1',
    });
  });

  it('normalizes canonical error envelopes with machine-readable details', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('token-1');
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          ok: false,
          error: {
            code: 'CONFLICT',
            message: 'Operation ID was already used for a different physical sale',
            details: { reason: 'operation_id_conflict' },
          },
        },
        { status: 409, correlationId: 'corr-conflict-envelope' },
      ),
    );

    await expect(
      apiClient.post('/inventory/physical-sales', {}, { schema: z.unknown() }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
      message: 'Operation ID was already used for a different physical sale',
      correlationId: 'corr-conflict-envelope',
      details: { reason: 'operation_id_conflict' },
    });
  });

  it('fails closed on response contract mismatch', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('token-1');
    fetchMock.mockResolvedValue(jsonResponse({ unexpected: true }, { correlationId: 'corr-2' }));

    const schema = z.object({ ok: z.literal(true) });
    const promise = apiClient.get('/example', { schema });

    await expect(promise).rejects.toBeInstanceOf(ContractValidationError);
    await expect(promise).rejects.toMatchObject({ correlationId: 'corr-2' });
  });

  it('validates no-content responses instead of bypassing contracts', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('token-1');
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await expect(apiClient.delete('/example/resource')).resolves.toBeUndefined();

    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(apiClient.get('/example', { schema: OkResponseSchema })).rejects.toBeInstanceOf(
      ContractValidationError,
    );
  });

  it('normalizes network failure without exposing transport details', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('token-1');
    fetchMock.mockRejectedValue(new TypeError('socket hang up'));

    await expect(apiClient.get('/health', { schema: z.unknown() })).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'The API is unreachable.',
      correlationId: expect.any(String),
    });
  });

  it('logs backend failures as support references without response payload details', async () => {
    vi.mocked(getStoredAccessToken).mockReturnValue('token-1');
    const events: MerchantTelemetryEvent[] = [];
    const restoreReporter = setAdminTelemetryReporter((event) => events.push(event));
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          message: 'sensitive backend failure detail',
          customerEmail: 'customer@example.com',
          secret: 'must-not-log',
        },
        { status: 500, correlationId: 'corr-support-500' },
      ),
    );

    try {
      await expect(
        apiClient.get('/payments/events', { schema: z.unknown() }),
      ).rejects.toMatchObject({ status: 500 });
    } finally {
      restoreReporter();
    }

    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      feature: 'api-client',
      action: 'request-failed',
      route: '/payments/events',
      status: 500,
      correlationId: 'corr-support-500',
    });
    expect(JSON.stringify(events[0])).not.toContain('sensitive backend failure detail');
    expect(JSON.stringify(events[0])).not.toContain('customer@example.com');
    expect(JSON.stringify(events[0])).not.toContain('must-not-log');
  });
});
