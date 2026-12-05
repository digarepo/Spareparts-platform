// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import type { AuthResponse } from '@spareparts/contracts/iam';

import {
  confirmCustomerPasswordReset,
  loginCustomer,
  logoutCustomer,
  persistCustomerAuthResponse,
  refreshCustomerSession,
  registerCustomer,
  requestCustomerPasswordReset,
  resolveStoredCustomerSession,
} from './customer-auth';
import {
  clearStoredCustomerAuthTokens,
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

function errorResponse(status: number, code = 'UNAUTHORIZED') {
  return jsonResponse(status, { ok: false, error: { code, message: 'Rejected' } });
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

function fetchMock() {
  const mock = vi.fn();
  vi.stubGlobal('fetch', mock);
  return mock;
}

function requestAt(mock: ReturnType<typeof vi.fn>, index: number) {
  return {
    url: String(mock.mock.calls[index]?.[0]),
    init: mock.mock.calls[index]?.[1] as RequestInit,
  };
}

describe('customer authentication client', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    clearStoredCustomerAuthTokens();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearStoredCustomerAuthTokens();
  });

  it('requests password recovery through the non-enumerating pre-auth endpoint', async () => {
    const mock = fetchMock().mockResolvedValue(jsonResponse(202, { accepted: true }));

    const response = await requestCustomerPasswordReset('buyer@example.com');

    expect(response).toEqual({ accepted: true });
    const { url, init } = requestAt(mock, 0);
    expect(url).toBe('http://localhost:3000/auth/password/reset');
    expect(JSON.parse(String(init.body))).toEqual({ email: 'buyer@example.com' });
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('confirms password recovery without attaching customer credentials', async () => {
    const mock = fetchMock().mockResolvedValue(jsonResponse(200, { success: true }));

    const response = await confirmCustomerPasswordReset('reset-token', 'new-password-123');

    expect(response).toEqual({ success: true });
    const { url, init } = requestAt(mock, 0);
    expect(url).toBe('http://localhost:3000/auth/password/reset/confirm');
    expect(JSON.parse(String(init.body))).toEqual({
      token: 'reset-token',
      password: 'new-password-123',
    });
    expect((init.headers as Record<string, string>)['x-actor-kind']).toBe('anonymous');
  });

  it('registers a customer through the customer scope without sending existing credentials', async () => {
    const mock = fetchMock().mockResolvedValue(jsonResponse(201, authResponse()));

    const response = await registerCustomer('buyer@example.com', 'password-123');

    expect(response.refreshToken).toBeTruthy();
    const { url, init } = requestAt(mock, 0);
    expect(url).toBe('http://localhost:3000/auth/register');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      email: 'buyer@example.com',
      password: 'password-123',
      scopeCode: 'customer',
    });
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    expect(headers['x-actor-kind']).toBe('anonymous');
  });

  it('logs in with the complete token-pair contract', async () => {
    const mock = fetchMock().mockResolvedValue(jsonResponse(200, authResponse()));

    const response = await loginCustomer('buyer@example.com', 'password-123');

    expect(response.accessToken.length).toBeGreaterThan(32);
    expect(response.refreshToken.length).toBeGreaterThan(32);
    expect(String(requestAt(mock, 0).url)).toBe('http://localhost:3000/auth/login');
  });

  it('persists access and refresh tokens atomically and activates the access token', () => {
    const response = authResponse();

    const proof = persistCustomerAuthResponse(response);

    expect(proof.accountId).toBe(accountId);
    expect(getStoredAccessToken()).toBe(response.accessToken);
    expect(getStoredRefreshToken()).toBe(response.refreshToken);
    expect(getActiveCustomerAccessToken()).toBe(response.accessToken);
  });

  it('rotates and stores the complete token pair on refresh', async () => {
    const initial = authResponse({ refreshToken: `old-${'r'.repeat(48)}` });
    const rotated = authResponse({
      accessToken: jwtWithExpiry(Math.floor(Date.now() / 1000) + 1200),
      refreshToken: `new-${'r'.repeat(48)}`,
    });
    persistCustomerAuthResponse(initial);
    const mock = fetchMock().mockResolvedValue(jsonResponse(200, rotated));

    const result = await refreshCustomerSession();

    expect(result).toMatchObject({ status: 'refreshed' });
    expect(JSON.parse(String(requestAt(mock, 0).init.body))).toEqual({
      refreshToken: initial.refreshToken,
    });
    expect(getStoredAccessToken()).toBe(rotated.accessToken);
    expect(getStoredRefreshToken()).toBe(rotated.refreshToken);
    expect(getActiveCustomerAccessToken()).toBe(rotated.accessToken);
  });

  it('single-flights concurrent refresh requests', async () => {
    persistCustomerAuthResponse(authResponse());
    let resolveFetch: ((response: Response) => void) | undefined;
    const mock = fetchMock().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const first = refreshCustomerSession();
    const second = refreshCustomerSession();
    expect(second).toBe(first);
    resolveFetch?.(jsonResponse(200, authResponse()));
    await expect(first).resolves.toMatchObject({ status: 'refreshed' });
    await expect(second).resolves.toMatchObject({ status: 'refreshed' });
    expect(mock).toHaveBeenCalledOnce();
  });

  it('clears rejected credentials without clearing guest cart possession state', async () => {
    persistCustomerAuthResponse(authResponse());
    window.localStorage.setItem('sf.cart.v1', JSON.stringify({ lines: [] }));
    window.localStorage.setItem('sf.cartSession', 'guest-possession-token');
    fetchMock().mockResolvedValue(errorResponse(401));

    const result = await refreshCustomerSession();

    expect(result.status).toBe('unauthenticated');
    expect(getStoredAccessToken()).toBeNull();
    expect(getStoredRefreshToken()).toBeNull();
    expect(getActiveCustomerAccessToken()).toBeNull();
    expect(window.localStorage.getItem('sf.cart.v1')).not.toBeNull();
    expect(window.localStorage.getItem('sf.cartSession')).toBe('guest-possession-token');
  });

  it('does not restore rotated credentials after local sign-out wins a refresh race', async () => {
    persistCustomerAuthResponse(authResponse());
    let resolveFetch: ((response: Response) => void) | undefined;
    fetchMock().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const refresh = refreshCustomerSession();
    clearStoredCustomerAuthTokens();
    resolveFetch?.(jsonResponse(200, authResponse()));

    await expect(refresh).resolves.toMatchObject({ status: 'unauthenticated' });
    expect(getStoredAccessToken()).toBeNull();
    expect(getStoredRefreshToken()).toBeNull();
    expect(getActiveCustomerAccessToken()).toBeNull();
  });

  it('preserves stored credentials when refresh is temporarily unavailable', async () => {
    const initial = authResponse();
    persistCustomerAuthResponse(initial);
    fetchMock().mockRejectedValue(new TypeError('network'));

    const result = await refreshCustomerSession();

    expect(result.status).toBe('unavailable');
    expect(getStoredAccessToken()).toBe(initial.accessToken);
    expect(getStoredRefreshToken()).toBe(initial.refreshToken);
  });

  it('refreshes an expired stored access token before accepting the session', async () => {
    const expired = jwtWithExpiry(Math.floor(Date.now() / 1000) - 5);
    const rotated = authResponse();
    storeCustomerAuthTokens({ accessToken: expired, refreshToken: `stored-${'r'.repeat(48)}` });
    const mock = fetchMock().mockResolvedValue(jsonResponse(200, rotated));

    const resolution = await resolveStoredCustomerSession();

    expect(resolution.status).toBe('authenticated');
    expect(mock).toHaveBeenCalledOnce();
    expect(String(requestAt(mock, 0).url)).toBe('http://localhost:3000/auth/refresh');
    expect(getActiveCustomerAccessToken()).toBe(rotated.accessToken);
  });

  it('validates an unexpired stored access token before activation', async () => {
    const accessToken = jwtWithExpiry(Math.floor(Date.now() / 1000) + 600);
    storeCustomerAuthTokens({ accessToken, refreshToken: `stored-${'r'.repeat(48)}` });
    const mock = fetchMock().mockResolvedValue(
      jsonResponse(200, { valid: true, user: { identityId, accountId, scope: 'customer' } }),
    );

    const resolution = await resolveStoredCustomerSession();

    expect(resolution).toMatchObject({ status: 'authenticated', proof: { accountId } });
    expect(mock).toHaveBeenCalledOnce();
    expect(String(requestAt(mock, 0).url)).toBe('http://localhost:3000/auth/validate');
    expect(getActiveCustomerAccessToken()).toBe(accessToken);
  });

  it('falls back to refresh when access-token validation rejects the token', async () => {
    const accessToken = jwtWithExpiry(Math.floor(Date.now() / 1000) + 600);
    storeCustomerAuthTokens({ accessToken, refreshToken: `stored-${'r'.repeat(48)}` });
    const rotated = authResponse();
    const mock = fetchMock()
      .mockResolvedValueOnce(errorResponse(401))
      .mockResolvedValueOnce(jsonResponse(200, rotated));

    const resolution = await resolveStoredCustomerSession();

    expect(resolution.status).toBe('authenticated');
    expect(mock).toHaveBeenCalledTimes(2);
    expect(String(requestAt(mock, 0).url)).toBe('http://localhost:3000/auth/validate');
    expect(String(requestAt(mock, 1).url)).toBe('http://localhost:3000/auth/refresh');
  });

  it('resolves unauthenticated and clears credentials when refresh is rejected', async () => {
    const expired = jwtWithExpiry(Math.floor(Date.now() / 1000) - 5);
    storeCustomerAuthTokens({ accessToken: expired, refreshToken: `stored-${'r'.repeat(48)}` });
    fetchMock().mockResolvedValue(errorResponse(401));

    const resolution = await resolveStoredCustomerSession();

    expect(resolution.status).toBe('unauthenticated');
    expect(getStoredAccessToken()).toBeNull();
    expect(getStoredRefreshToken()).toBeNull();
  });

  it('resolves unavailable without destroying credentials when refresh cannot complete', async () => {
    const expired = jwtWithExpiry(Math.floor(Date.now() / 1000) - 5);
    const refreshToken = `stored-${'r'.repeat(48)}`;
    storeCustomerAuthTokens({ accessToken: expired, refreshToken });
    fetchMock().mockRejectedValue(new TypeError('network'));

    const resolution = await resolveStoredCustomerSession();

    expect(resolution.status).toBe('unavailable');
    expect(getStoredAccessToken()).toBe(expired);
    expect(getStoredRefreshToken()).toBe(refreshToken);
  });

  it('sends the refresh token for server-side logout and tolerates revocation failure', async () => {
    const refreshToken = `logout-${'r'.repeat(48)}`;
    const mock = fetchMock().mockResolvedValue(new Response(null, { status: 204 }));

    await expect(logoutCustomer(refreshToken)).resolves.toBeUndefined();

    expect(String(requestAt(mock, 0).url)).toBe('http://localhost:3000/auth/logout');
    expect(JSON.parse(String(requestAt(mock, 0).init.body))).toEqual({
      refreshToken,
      logoutAll: false,
    });

    fetchMock().mockResolvedValue(errorResponse(400, 'VALIDATION_ERROR'));
    await expect(logoutCustomer(refreshToken)).resolves.toBeUndefined();
  });
});
