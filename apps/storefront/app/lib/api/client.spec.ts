import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { api, ApiError, ContractValidationError } from './index';

const jsonResponse = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

describe('storefront API client', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('attaches correlation, actor, and authorization headers', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await api.get(
      '/example',
      { actorKind: 'customer', accessToken: 'token-1' },
      z.object({ ok: z.boolean() }),
    );

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/i);
    expect(headers['x-actor-kind']).toBe('customer');
    expect(headers.Authorization).toBe('Bearer token-1');
  });

  it('sends JSON request bodies for PUT mutations', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await api.put('/example', { lines: [] }, {}, z.object({ ok: z.boolean() }));

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('PUT');
    expect(init.body).toBe(JSON.stringify({ lines: [] }));
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });

  it('normalizes the API error envelope and preserves the echoed correlation reference', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(
            403,
            { ok: false, error: { code: 'FORBIDDEN', message: 'Not allowed' } },
            { 'x-correlation-id': 'server-ref-1' },
          ),
        ),
    );

    const error = await api.get('/example').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
      message: 'Not allowed',
      correlationId: 'server-ref-1',
    });
  });

  it('keeps a client correlation reference on network failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('failed to fetch')));
    const error = await api.get('/example').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('NETWORK_ERROR');
    expect((error as ApiError).correlationId).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it('rejects invalid response contracts explicitly', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, { unexpected: true })));
    const error = await api
      .get('/example', {}, z.object({ ok: z.boolean() }))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ContractValidationError);
  });
});
