import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { ServiceUnavailableException } from '@nestjs/common';
import { of } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { RateLimitInterceptor } from './rate-limit.interceptor';

describe('RateLimitInterceptor', () => {
  it('fails closed with 503 when the coordination dependency fails', async () => {
    const interceptor = new RateLimitInterceptor({
      consume: async () => {
        throw new Error('redis down');
      },
    } as never);
    const context = executionContext({
      path: '/catalog/products',
      method: 'GET',
      ip: '127.0.0.1',
    });

    await expect(interceptor.intercept(context, handler())).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('returns explicit 429 and retry metadata before handler execution', async () => {
    const previousOverride = process.env.RATE_LIMIT_AUTHENTICATION_PER_MINUTE;
    process.env.RATE_LIMIT_AUTHENTICATION_PER_MINUTE = '30';
    const response = responseDouble();
    const interceptor = new RateLimitInterceptor({
      consume: async () => ({
        allowed: false,
        current: 31,
        limit: 30,
        remaining: 0,
        retryAfterSeconds: 12,
        resetAtUnixSeconds: 1000,
      }),
    } as never);
    const context = executionContext(
      { path: '/auth/login', method: 'POST', ip: '127.0.0.1' },
      response,
    );
    let executed = false;

    await expect(
      interceptor.intercept(context, {
        handle: () => {
          executed = true;
          return of(null);
        },
      }),
    ).rejects.toMatchObject({ status: 429 });
    expect(executed).toBe(false);
    expect(response.headers['retry-after']).toBe('12');
    expect(response.headers['x-ratelimit-limit']).toBe('30');
    if (previousOverride === undefined) delete process.env.RATE_LIMIT_AUTHENTICATION_PER_MINUTE;
    else process.env.RATE_LIMIT_AUTHENTICATION_PER_MINUTE = previousOverride;
  });

  it('scopes tenant actors by tenant and hashed actor fingerprint', async () => {
    let consumedKey = '';
    const interceptor = new RateLimitInterceptor({
      consume: async (key: string) => {
        consumedKey = key;
        return {
          allowed: true,
          current: 1,
          limit: 600,
          remaining: 599,
          retryAfterSeconds: 0,
          resetAtUnixSeconds: 1000,
        };
      },
    } as never);
    const context = executionContext({
      path: '/fulfillments/abc',
      method: 'PATCH',
      ip: '127.0.0.1',
      auth: { accountId: 'account-secret-identifier', tenantId: 'tenant-1', scope: 'tenant' },
    });

    const result = await interceptor.intercept(context, handler());
    expect(result).toBeDefined();
    expect(consumedKey).toContain('tenant-1');
    expect(consumedKey).toContain('actor_');
    expect(consumedKey).not.toContain('account-secret-identifier');
  });
});

function handler(): CallHandler {
  return { handle: () => of(null) };
}

function responseDouble() {
  return {
    headers: {} as Record<string, string>,
    setHeader(name: string, value: string) {
      this.headers[name] = value;
    },
  };
}

function executionContext(request: Record<string, unknown>, response = responseDouble()) {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as ExecutionContext;
}
