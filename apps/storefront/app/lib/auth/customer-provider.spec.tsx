// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { AuthResponse } from '@spareparts/contracts/iam';

import { api } from '../api';
import { queryKeys } from '../query';
import { CustomerProvider, useCustomer } from './customer-context';
import {
  getActiveCustomerAccessToken,
  getStoredAccessToken,
  getStoredRefreshToken,
  storeCustomerAuthTokens,
} from './session-storage';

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

function jwtWithExpiry(exp: number): string {
  const encode = (value: object) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode({ alg: 'none' })}.${encode({ exp })}.${'signature'.repeat(6)}`;
}

function authResponse(overrides: Partial<AuthResponse> = {}): AuthResponse {
  return {
    accessToken: jwtWithExpiry(Math.floor(Date.now() / 1000) + 900),
    refreshToken: `refresh-${'x'.repeat(48)}`,
    tokenType: 'Bearer',
    expiresIn: 900,
    refreshExpires: 604800,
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

describe('customer auth provider integration', () => {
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
  });

  it('signs in with both tokens and uses the activated access token for customer requests', async () => {
    const response = authResponse();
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
    expect(getStoredAccessToken()).toBe(response.accessToken);
    expect(getStoredRefreshToken()).toBe(response.refreshToken);
    expect(getActiveCustomerAccessToken()).toBe(response.accessToken);
    expect(JSON.parse(String(requestAt(mock, 0).init.body))).toEqual({
      email: 'buyer@example.com',
      password: 'password-123',
      scopeCode: 'customer',
    });

    await act(async () => {
      await api.get('/example', {}, z.object({ ok: z.boolean() }));
    });
    const retryHeaders = requestAt(mock, 1).init.headers as Record<string, string>;
    expect(retryHeaders.Authorization).toBe(`Bearer ${response.accessToken}`);
    expect(retryHeaders['x-actor-kind']).toBe('customer');
  });

  it('registers and immediately establishes a customer session', async () => {
    const response = authResponse();
    const mock = vi.fn().mockResolvedValue(jsonResponse(201, response));
    vi.stubGlobal('fetch', mock);
    await renderProvider();

    await act(async () => latest?.signUp('new@example.com', 'password-123'));

    expect(latest?.isAuthenticated).toBe(true);
    expect(latest?.session?.accountId).toBe(accountId);
    expect(String(requestAt(mock, 0).url)).toBe('http://localhost:3000/auth/register');
    expect(getStoredRefreshToken()).toBe(response.refreshToken);
  });

  it('logs out through the refresh token, clears private queries, and preserves guest cart state', async () => {
    const response = authResponse();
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
      refreshToken: response.refreshToken,
      logoutAll: false,
    });
    expect(latest?.status).toBe('unauthenticated');
    expect(getStoredAccessToken()).toBeNull();
    expect(getStoredRefreshToken()).toBeNull();
    expect(getActiveCustomerAccessToken()).toBeNull();
    expect(queryClient.getQueryData(queryKeys.orders(accountId))).toBeUndefined();
    expect(queryClient.getQueryData(queryKeys.order(accountId, 'order-1'))).toBeUndefined();
    expect(queryClient.getQueryData(queryKeys.notifications(accountId))).toBeUndefined();
    expect(queryClient.getQueryData(queryKeys.catalog('tenant-1'))).toEqual({ products: [] });
    expect(window.localStorage.getItem('sf.cart.v1')).not.toBeNull();
    expect(window.localStorage.getItem('sf.cartSession')).toBe('guest-possession-token');
    expect(window.localStorage.getItem('sf.cartSession.expiresAt')).not.toBeNull();
  });

  it('refreshes a rejected request once and retries it with the rotated access token', async () => {
    const initial = authResponse({ refreshToken: `old-${'r'.repeat(48)}` });
    const rotated = authResponse({
      accessToken: jwtWithExpiry(Math.floor(Date.now() / 1000) + 1200),
      refreshToken: `new-${'r'.repeat(48)}`,
    });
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
    const retryHeaders = requestAt(mock, 3).init.headers as Record<string, string>;
    expect(retryHeaders.Authorization).toBe(`Bearer ${rotated.accessToken}`);
    expect(getStoredRefreshToken()).toBe(rotated.refreshToken);
    expect(latest?.isAuthenticated).toBe(true);
  });

  it('renews shortly before access-token expiry without another validation round trip', async () => {
    vi.useFakeTimers();
    const accessToken = jwtWithExpiry(Math.floor(Date.now() / 1000) + 31);
    const refreshToken = `stored-${'r'.repeat(48)}`;
    const rotated = authResponse({
      accessToken: jwtWithExpiry(Math.floor(Date.now() / 1000) + 900),
      refreshToken: `rotated-${'r'.repeat(48)}`,
    });
    storeCustomerAuthTokens({ accessToken, refreshToken });
    const mock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, { valid: true, user: { identityId, accountId, scope: 'customer' } }),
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
    expect(getStoredAccessToken()).toBe(rotated.accessToken);
    expect(getStoredRefreshToken()).toBe(rotated.refreshToken);
    expect(latest?.isAuthenticated).toBe(true);
  });
});
