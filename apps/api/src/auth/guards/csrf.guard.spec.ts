import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { beforeEach, describe, expect, it } from 'vitest';

import { customerCookieConfigFromEnv } from '../customer-session-cookies';
import { CustomerCsrfGuard } from './csrf.guard';

const CSRF_COOKIE = customerCookieConfigFromEnv().names.csrf;
const REFRESH_COOKIE = customerCookieConfigFromEnv().names.refresh;

function requestFor(input: {
  method?: string;
  url?: string;
  headers?: Record<string, string>;
  body?: unknown;
}): Request {
  return {
    method: input.method ?? 'POST',
    originalUrl: input.url ?? '/carts',
    url: input.url ?? '/carts',
    headers: input.headers ?? {},
    body: input.body,
  } as unknown as Request;
}

function contextFor(request: Request): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('CustomerCsrfGuard', () => {
  const guard = new CustomerCsrfGuard();

  beforeEach(() => {
    delete process.env.CUSTOMER_AUTH_COOKIE_SECURE;
    delete process.env.CUSTOMER_AUTH_COOKIE_SAMESITE;
  });

  it('allows safe methods unconditionally', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      expect(
        guard.canActivate(contextFor(requestFor({ method, url: '/carts' }))),
      ).toBe(true);
    }
  });

  it('bypasses the check for bearer transport', () => {
    const request = requestFor({
      headers: {
        authorization: 'Bearer token',
        cookie: `${REFRESH_COOKIE}=refresh; ${CSRF_COOKIE}=csrf`,
      },
    });
    expect(guard.canActivate(contextFor(request))).toBe(true);
  });

  it('bypasses the check when no customer session cookies exist', () => {
    expect(
      guard.canActivate(contextFor(requestFor({ url: '/carts' }))),
    ).toBe(true);
  });

  it('allows exempt pre-auth endpoints', () => {
    const request = requestFor({
      url: '/auth/login',
      headers: { cookie: `${REFRESH_COOKIE}=refresh` },
    });
    expect(guard.canActivate(contextFor(request))).toBe(true);
  });

  it('allows cookie-only /auth/refresh exemption only with a body bearer token', () => {
    const cookie = `${REFRESH_COOKIE}=refresh`;
    const withBodyToken = requestFor({
      url: '/auth/refresh',
      headers: { cookie },
      body: { refreshToken: 'rt' },
    });
    expect(guard.canActivate(contextFor(withBodyToken))).toBe(true);

    const cookieOnly = requestFor({ url: '/auth/refresh', headers: { cookie } });
    expect(() => guard.canActivate(contextFor(cookieOnly))).toThrow(
      ForbiddenException,
    );
  });

  it('rejects a mutation with cookies but no CSRF header', () => {
    const request = requestFor({
      url: '/customer/profile',
      headers: { cookie: `${REFRESH_COOKIE}=refresh; ${CSRF_COOKIE}=abc` },
    });
    expect(() => guard.canActivate(contextFor(request))).toThrow(
      ForbiddenException,
    );
  });

  it('rejects a mismatched CSRF header', () => {
    const request = requestFor({
      url: '/customer/profile',
      headers: {
        cookie: `${REFRESH_COOKIE}=refresh; ${CSRF_COOKIE}=abc`,
        'x-csrf-token': 'different',
      },
    });
    expect(() => guard.canActivate(contextFor(request))).toThrow(
      ForbiddenException,
    );
  });

  it('allows a mutation echoing the CSRF cookie value', () => {
    const request = requestFor({
      url: '/customer/profile',
      headers: {
        cookie: `${REFRESH_COOKIE}=refresh; ${CSRF_COOKIE}=abc`,
        'x-csrf-token': 'abc',
      },
    });
    expect(guard.canActivate(contextFor(request))).toBe(true);
  });
});
