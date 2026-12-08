// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import type { CookieAuthResponse } from '@spareparts/contracts/iam';

import {
  confirmCustomerEmailVerification,
  confirmCustomerPasswordReset,
  loginCustomer,
  logoutCustomer,
  persistCustomerAuthResponse,
  refreshCustomerSession,
  registerCustomer,
  requestCustomerPasswordReset,
  resendCustomerEmailVerification,
  resolveCustomerSession,
} from './customer-auth';
import {
  clearCustomerSessionState,
  customerSessionExpiryMs,
  hasActiveCustomerSession,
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

function clearCookieJar() {
  document.cookie.split(';').forEach((entry) => {
    const name = entry.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  });
}

function plantCsrfCookie(value = `cookie-${'c'.repeat(40)}`) {
  document.cookie = `spareparts_customer_csrf=${value}; path=/`;
}

describe('customer authentication client (cookie transport)', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    clearCookieJar();
    clearCustomerSessionState();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearCustomerSessionState();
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

  it('confirms email verification through the pre-auth endpoint without customer credentials', async () => {
    const mock = fetchMock().mockResolvedValue(jsonResponse(200, { verified: true }));

    const response = await confirmCustomerEmailVerification('verification-token');

    expect(response).toEqual({ verified: true });
    const { url, init } = requestAt(mock, 0);
    expect(url).toBe('http://localhost:3000/auth/email/verification/confirm');
    expect(JSON.parse(String(init.body))).toEqual({ token: 'verification-token' });
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    expect(headers['x-actor-kind']).toBe('anonymous');
  });

  it('resends email verification through the cookie session without a bearer header', async () => {
    persistCustomerAuthResponse(cookieAuthResponse());
    const mock = fetchMock().mockResolvedValue(
      jsonResponse(202, { accepted: true, emailVerified: false }),
    );

    const response = await resendCustomerEmailVerification();

    expect(response).toEqual({ accepted: true, emailVerified: false });
    const { url, init } = requestAt(mock, 0);
    expect(url).toBe('http://localhost:3000/auth/email/verification/resend');
    expect(init.body).toBeUndefined();
    expect(init.credentials).toBe('include');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    expect(headers['x-actor-kind']).toBe('customer');
  });

  it('registers with the cookie transport and never persists tokens in web storage', async () => {
    const mock = fetchMock().mockResolvedValue(jsonResponse(201, cookieAuthResponse()));

    const response = await registerCustomer('buyer@example.com', 'password-123');

    expect(response.credentialTransport).toBe('cookie');
    expect('accessToken' in response).toBe(false);
    expect('refreshToken' in response).toBe(false);
    const { url, init } = requestAt(mock, 0);
    expect(url).toBe('http://localhost:3000/auth/register');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(JSON.parse(String(init.body))).toEqual({
      email: 'buyer@example.com',
      password: 'password-123',
      scopeCode: 'customer',
      credentialTransport: 'cookie',
    });
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    expect(headers['x-actor-kind']).toBe('anonymous');
    expect(window.sessionStorage.length).toBe(0);
    expect(window.localStorage.length).toBe(0);
  });

  it('logs in with the cookie transport contract', async () => {
    const mock = fetchMock().mockResolvedValue(jsonResponse(200, cookieAuthResponse()));

    const response = await loginCustomer('buyer@example.com', 'password-123');

    expect(response.credentialTransport).toBe('cookie');
    expect(String(requestAt(mock, 0).url)).toBe('http://localhost:3000/auth/login');
    expect(JSON.parse(String(requestAt(mock, 0).init.body))).toEqual({
      email: 'buyer@example.com',
      password: 'password-123',
      scopeCode: 'customer',
      credentialTransport: 'cookie',
    });
  });

  it('fails closed when login resolves to an MFA challenge', async () => {
    const mock = fetchMock().mockResolvedValue(
      jsonResponse(200, {
        mfaRequired: true,
        mfaTicket: `ticket-${'t'.repeat(48)}`,
        expiresIn: 300,
      }),
    );

    await expect(loginCustomer('buyer@example.com', 'password-123')).rejects.toMatchObject({
      name: 'CustomerMfaRequiredError',
    });
    expect(mock).toHaveBeenCalledOnce();
  });

  it('rejects bearer-shaped responses as transport confusion during parsing', async () => {
    // A bearer-shaped body lacks the cookie-transport marker; the contract
    // parse fails and nothing is established.
    fetchMock().mockResolvedValue(
      jsonResponse(200, {
        accessToken: `access-${'a'.repeat(48)}`,
        refreshToken: `refresh-${'r'.repeat(48)}`,
        tokenType: 'Bearer',
        expiresIn: 900,
        refreshExpires: 604800,
        user: { identityId, accountId, sessionId, scopeCode: 'customer' },
      }),
    );

    await expect(loginCustomer('buyer@example.com', 'password-123')).rejects.toBeTruthy();
    expect(hasActiveCustomerSession()).toBe(false);
  });

  it('establishes non-secret session metadata without persisting any credential', () => {
    const response = cookieAuthResponse();

    const proof = persistCustomerAuthResponse(response);

    expect(proof.accountId).toBe(accountId);
    expect(proof.accessTokenExpiresAtMs).toBe(response.accessTokenExpiresAt);
    expect(hasActiveCustomerSession()).toBe(true);
    expect(customerSessionExpiryMs()).toBe(response.accessTokenExpiresAt);
    expect(window.sessionStorage.length).toBe(0);
    expect(window.localStorage.length).toBe(0);
  });

  it('refreshes through the cookie transport without naming a token and echoes the CSRF header', async () => {
    persistCustomerAuthResponse(cookieAuthResponse());
    const rotated = cookieAuthResponse({ accessTokenExpiresAt: Date.now() + 1_200_000 });
    const mock = fetchMock().mockResolvedValue(jsonResponse(200, rotated));

    const result = await refreshCustomerSession();

    expect(result).toMatchObject({ status: 'refreshed' });
    const { url, init } = requestAt(mock, 0);
    expect(url).toBe('http://localhost:3000/auth/refresh');
    expect(JSON.parse(String(init.body))).toEqual({ credentialTransport: 'cookie' });
    expect(init.credentials).toBe('include');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    expect(headers['x-csrf-token']).toBe(cookieAuthResponse().csrfToken);
  });

  it('single-flights concurrent refresh requests', async () => {
    persistCustomerAuthResponse(cookieAuthResponse());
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
    resolveFetch?.(jsonResponse(200, cookieAuthResponse()));
    await expect(first).resolves.toMatchObject({ status: 'refreshed' });
    await expect(second).resolves.toMatchObject({ status: 'refreshed' });
    expect(mock).toHaveBeenCalledOnce();
  });

  it('clears the session state on refresh rejection without touching guest cart possession state', async () => {
    persistCustomerAuthResponse(cookieAuthResponse());
    window.localStorage.setItem('sf.cart.v1', JSON.stringify({ lines: [] }));
    window.localStorage.setItem('sf.cartSession', 'guest-possession-token');
    fetchMock().mockResolvedValue(errorResponse(401));

    const result = await refreshCustomerSession();

    expect(result.status).toBe('unauthenticated');
    expect(hasActiveCustomerSession()).toBe(false);
    expect(window.localStorage.getItem('sf.cart.v1')).not.toBeNull();
    expect(window.localStorage.getItem('sf.cartSession')).toBe('guest-possession-token');
  });

  it('does not restore the session after local sign-out wins a refresh race', async () => {
    persistCustomerAuthResponse(cookieAuthResponse());
    let resolveFetch: ((response: Response) => void) | undefined;
    fetchMock().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const refresh = refreshCustomerSession();
    clearCustomerSessionState();
    resolveFetch?.(jsonResponse(200, cookieAuthResponse()));

    await expect(refresh).resolves.toMatchObject({ status: 'unauthenticated' });
    expect(hasActiveCustomerSession()).toBe(false);
  });

  it('keeps the session state when refresh is temporarily unavailable', async () => {
    const initial = cookieAuthResponse();
    persistCustomerAuthResponse(initial);
    fetchMock().mockRejectedValue(new TypeError('network'));

    const result = await refreshCustomerSession();

    expect(result.status).toBe('unavailable');
    expect(hasActiveCustomerSession()).toBe(true);
    expect(customerSessionExpiryMs()).toBe(initial.accessTokenExpiresAt);
  });

  it('resolves unauthenticated without a network round trip when no session cookie exists', async () => {
    const mock = fetchMock();

    const resolution = await resolveCustomerSession();

    expect(resolution.status).toBe('unauthenticated');
    expect(mock).not.toHaveBeenCalled();
  });

  it('validates the cookie session when the CSRF marker is present', async () => {
    plantCsrfCookie();
    const expiresAt = Date.now() + 600_000;
    const mock = fetchMock().mockResolvedValue(
      jsonResponse(200, {
        valid: true,
        accessTokenExpiresAt: expiresAt,
        user: { identityId, accountId, scope: 'customer' },
      }),
    );

    const resolution = await resolveCustomerSession();

    expect(resolution).toMatchObject({
      status: 'authenticated',
      proof: { accountId, accessTokenExpiresAtMs: expiresAt },
    });
    expect(mock).toHaveBeenCalledOnce();
    const { url, init } = requestAt(mock, 0);
    expect(url).toBe('http://localhost:3000/auth/validate');
    expect(init.credentials).toBe('include');
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(hasActiveCustomerSession()).toBe(true);
  });

  it('falls back to refresh when validation rejects the session', async () => {
    plantCsrfCookie();
    const rotated = cookieAuthResponse();
    const mock = fetchMock()
      .mockResolvedValueOnce(errorResponse(401))
      .mockResolvedValueOnce(jsonResponse(200, rotated));

    const resolution = await resolveCustomerSession();

    expect(resolution.status).toBe('authenticated');
    expect(mock).toHaveBeenCalledTimes(2);
    expect(String(requestAt(mock, 0).url)).toBe('http://localhost:3000/auth/validate');
    expect(String(requestAt(mock, 1).url)).toBe('http://localhost:3000/auth/refresh');
  });

  it('resolves unauthenticated when validation and refresh both reject', async () => {
    plantCsrfCookie();
    fetchMock().mockResolvedValue(errorResponse(401));

    const resolution = await resolveCustomerSession();

    expect(resolution.status).toBe('unauthenticated');
    expect(hasActiveCustomerSession()).toBe(false);
  });

  it('resolves unavailable without destroying the session state when the server is unreachable', async () => {
    persistCustomerAuthResponse(cookieAuthResponse());
    fetchMock().mockRejectedValue(new TypeError('network'));

    const resolution = await resolveCustomerSession();

    expect(resolution.status).toBe('unavailable');
  });

  it('logs out through the cookie transport and tolerates revocation failure', async () => {
    const mock = fetchMock().mockResolvedValue(new Response(null, { status: 204 }));

    await expect(logoutCustomer()).resolves.toBeUndefined();

    expect(String(requestAt(mock, 0).url)).toBe('http://localhost:3000/auth/logout');
    expect(JSON.parse(String(requestAt(mock, 0).init.body))).toEqual({
      credentialTransport: 'cookie',
      logoutAll: false,
    });

    fetchMock().mockResolvedValue(errorResponse(400, 'VALIDATION_ERROR'));
    await expect(logoutCustomer()).resolves.toBeUndefined();
  });
});
