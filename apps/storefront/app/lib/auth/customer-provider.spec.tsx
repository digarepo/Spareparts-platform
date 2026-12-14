// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { CookieAuthResponse } from '@spareparts/contracts/iam';

import { api } from '../api';
import { queryKeys } from '../query';
import { CustomerProvider, useCustomer } from './customer-context';
import { clearCustomerSessionState, hasActiveCustomerSession } from './session-storage';

const identityId = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const accountId = '01ARZ3NDEKTSV4RRFFQ69G5FAX';
const sessionId = '01ARZ3NDEKTSV4RRFFQ69G5FAY';

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function errorResponse(status: number) {
  return jsonResponse(status, {
    ok: false,
    error: { code: 'UNAUTHORIZED', message: 'Invalid or expired authentication token' },
  });
}

function cookieAuthResponse(overrides: Partial<CookieAuthResponse> = {}): CookieAuthResponse {
  return {
    credentialTransport: 'cookie',
    tokenType: 'Bearer',
    expiresIn: 900,
    refreshExpires: 604800,
    accessTokenExpiresAt: Date.now() + 900_000,
    csrfToken: `csrf-${'c'.repeat(40)}`,
    user: { identityId, accountId, sessionId, scopeCode: 'customer' },
    ...overrides,
  };
}

function requestAt(mock: ReturnType<typeof vi.fn>, index: number) {
  return {
    url: String(mock.mock.calls[index]?.[0]),
    init: mock.mock.calls[index]?.[1] as RequestInit,
  };
}

function clearCookieJar() {
  document.cookie.split(';').forEach((entry) => {
    const name = entry.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  });
}

describe('customer auth provider integration (cookie transport)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;
  let latest: ReturnType<typeof useCustomer> | null = null;

  function Probe() {
    latest = useCustomer();
    return null;
  }

  async function renderProvider() {
    queryClient = new QueryClient();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <CustomerProvider>
            <Probe />
          </CustomerProvider>
        </QueryClientProvider>,
      );
    });
    await act(async () => Promise.resolve());
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.sessionStorage.clear();
    window.localStorage.clear();
    clearCookieJar();
    clearCustomerSessionState();
    latest = null;
  });

  afterEach(async () => {
    if (root) {
      await act(async () => root.unmount());
    }
    container?.remove();
    queryClient?.clear();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    clearCustomerSessionState();
  });

  it('signs in through the cookie transport and never persists tokens in web storage', async () => {
    const response = cookieAuthResponse();
    const mock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, response))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    vi.stubGlobal('fetch', mock);
    await renderProvider();
    expect(latest?.status).toBe('unauthenticated');

    await act(async () => latest?.signIn('buyer@example.com', 'password-123'));

    expect(latest?.isAuthenticated).toBe(true);
    expect(latest?.session?.label).toBe('buyer@example.com');
    expect(latest?.session?.accessTokenExpiresAtMs).toBe(response.accessTokenExpiresAt);
    expect(hasActiveCustomerSession()).toBe(true);
    expect(window.sessionStorage.length).toBe(0);
    expect(window.localStorage.length).toBe(0);
    expect(JSON.parse(String(requestAt(mock, 0).init.body))).toEqual({
      email: 'buyer@example.com',
      password: 'password-123',
      scopeCode: 'customer',
      credentialTransport: 'cookie',
    });

    await act(async () => {
      await api.get('/example', {}, z.object({ ok: z.boolean() }));
    });
    const init = requestAt(mock, 1).init;
    const headers = init.headers as Record<string, string>;
    expect(init.credentials).toBe('include');
    expect(headers.Authorization).toBeUndefined();
    expect(headers['x-actor-kind']).toBe('customer');
  });

  it('registers and immediately establishes a customer session', async () => {
    const response = cookieAuthResponse();
    const mock = vi.fn().mockResolvedValue(jsonResponse(201, response));
    vi.stubGlobal('fetch', mock);
    await renderProvider();

    await act(async () => latest?.signUp('new@example.com', 'password-123'));

    expect(latest?.isAuthenticated).toBe(true);
    expect(latest?.session?.accountId).toBe(accountId);
    expect(String(requestAt(mock, 0).url)).toBe('http://localhost:3000/auth/register');
  });

  it('logs out through the cookie transport, clears private queries, and preserves guest cart state', async () => {
    const response = cookieAuthResponse();
    const mock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, response))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', mock);
    await renderProvider();
    await act(async () => latest?.signIn('buyer@example.com', 'password-123'));

    window.localStorage.setItem('sf.cart.v1', JSON.stringify({ lines: [{ lineId: 'line-1' }] }));
    window.localStorage.setItem('sf.cartSession', 'guest-possession-token');
    window.localStorage.setItem('sf.cartSession.expiresAt', '2026-12-05T00:00:00.000Z');
    queryClient.setQueryData(queryKeys.orders(accountId), { orders: [] });
    queryClient.setQueryData(queryKeys.order(accountId, 'order-1'), { id: 'order-1' });
    queryClient.setQueryData(queryKeys.notifications(accountId), { notifications: [] });
    queryClient.setQueryData(queryKeys.catalog('tenant-1'), { products: [] });

    await act(async () => latest?.signOut());

    expect(JSON.parse(String(requestAt(mock, 1).init.body))).toEqual({
      credentialTransport: 'cookie',
      logoutAll: false,
    });
    expect(latest?.status).toBe('unauthenticated');
    expect(hasActiveCustomerSession()).toBe(false);
    expect(queryClient.getQueryData(queryKeys.orders(accountId))).toBeUndefined();
    expect(queryClient.getQueryData(queryKeys.order(accountId, 'order-1'))).toBeUndefined();
    expect(queryClient.getQueryData(queryKeys.notifications(accountId))).toBeUndefined();
    expect(queryClient.getQueryData(queryKeys.catalog('tenant-1'))).toEqual({ products: [] });
    expect(window.localStorage.getItem('sf.cart.v1')).not.toBeNull();
    expect(window.localStorage.getItem('sf.cartSession')).toBe('guest-possession-token');
    expect(window.localStorage.getItem('sf.cartSession.expiresAt')).not.toBeNull();
  });

  it('refreshes a rejected request once and retries it through the rotated cookie session', async () => {
    const initial = cookieAuthResponse();
    const rotated = cookieAuthResponse({ accessTokenExpiresAt: Date.now() + 1_200_000 });
    const mock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, initial))
      .mockResolvedValueOnce(errorResponse(401))
      .mockResolvedValueOnce(jsonResponse(200, rotated))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    vi.stubGlobal('fetch', mock);
    await renderProvider();
    await act(async () => latest?.signIn('buyer@example.com', 'password-123'));

    let result: { ok: boolean } | undefined;
    await act(async () => {
      result = await api.get('/orders', {}, z.object({ ok: z.boolean() }));
    });

    expect(result).toEqual({ ok: true });
    expect(mock).toHaveBeenCalledTimes(4);
    expect(String(requestAt(mock, 1).url)).toBe('http://localhost:3000/orders');
    expect(String(requestAt(mock, 2).url)).toBe('http://localhost:3000/auth/refresh');
    expect(String(requestAt(mock, 3).url)).toBe('http://localhost:3000/orders');
    // The retry needs no token handling: the cookie jar carries the rotated
    // credentials automatically.
    expect(JSON.parse(String(requestAt(mock, 2).init.body))).toEqual({
      credentialTransport: 'cookie',
    });
    expect(latest?.isAuthenticated).toBe(true);
    expect(latest?.session?.accessTokenExpiresAtMs).toBe(rotated.accessTokenExpiresAt);
  });

  it('renews shortly before access-credential expiry using server-provided metadata', async () => {
    vi.useFakeTimers();
    // An existing cookie session whose access credential expires in 31s:
    // resolution validates once, then the proactive timer refreshes without
    // any JavaScript ever reading a token.
    document.cookie = `spareparts_customer_csrf=probe-csrf; path=/`;
    const expiresAt = Date.now() + 31_000;
    const rotated = cookieAuthResponse({ accessTokenExpiresAt: Date.now() + 900_000 });
    const mock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, {
          valid: true,
          accessTokenExpiresAt: expiresAt,
          user: { identityId, accountId, scope: 'customer' },
        }),
      )
      .mockResolvedValueOnce(jsonResponse(200, rotated));
    vi.stubGlobal('fetch', mock);

    await renderProvider();
    expect(latest?.isAuthenticated).toBe(true);
    expect(mock).toHaveBeenCalledOnce();
    expect(String(requestAt(mock, 0).url)).toBe('http://localhost:3000/auth/validate');

    await act(async () => {
      vi.advanceTimersByTime(1_100);
      await Promise.resolve();
    });

    expect(mock).toHaveBeenCalledTimes(2);
    expect(String(requestAt(mock, 1).url)).toBe('http://localhost:3000/auth/refresh');
    expect(latest?.isAuthenticated).toBe(true);
    expect(latest?.session?.accessTokenExpiresAtMs).toBe(rotated.accessTokenExpiresAt);
  });

  it('skips session resolution network work entirely when no session cookie exists', async () => {
    const mock = vi.fn();
    vi.stubGlobal('fetch', mock);

    await renderProvider();

    expect(latest?.status).toBe('unauthenticated');
    expect(mock).not.toHaveBeenCalled();
  });
});
