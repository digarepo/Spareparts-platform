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

  it('fails closed when a strict abuse lane cannot consult the coordination dependency', async () => {
    let calls = 0;
    const interceptor = new RateLimitInterceptor({
      consume: async () => {
        calls += 1;
        if (calls > 1) throw new Error('redis down');
        return {
          allowed: true,
          current: 1,
          remaining: 29,
          retryAfterSeconds: 0,
          resetAtUnixSeconds: 1000,
        };
      },
    } as never);
    const context = executionContext({
      path: '/auth/password/reset/confirm',
      method: 'POST',
      ip: '127.0.0.1',
      body: { token: 'f'.repeat(48), password: 'An0ther!Password' },
    });

    await expect(interceptor.intercept(context, handler())).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('layers strict reset request lanes without placing raw IP or email in keys', async () => {
    const keys: string[] = [];
    const interceptor = new RateLimitInterceptor({
      consume: async (key: string) => {
        keys.push(key);
        return {
          allowed: true,
          current: 1,
          remaining: 2,
          retryAfterSeconds: 0,
          resetAtUnixSeconds: 1000,
        };
      },
    } as never);
    const context = executionContext({
      path: '/auth/password/reset',
      method: 'POST',
      ip: '192.0.2.10',
      body: { email: 'Customer@Example.com' },
    });

    const result = await interceptor.intercept(context, handler());
    expect(result).toBeDefined();
    expect(keys).toHaveLength(3);
    expect(keys.some((key) => key.includes('auth_password_reset_request_ip'))).toBe(true);
    expect(keys.some((key) => key.includes('auth_password_reset_request_email'))).toBe(true);
    expect(keys.join(':')).not.toContain('192.0.2.10');
    expect(keys.join(':')).not.toContain('Customer@Example.com');
    expect(keys.join(':')).not.toContain('customer@example.com');
  });

  it('bounds login by IP and normalized email before credential evaluation', async () => {
    const keys: string[] = [];
    const interceptor = new RateLimitInterceptor({
      consume: async (key: string) => {
        keys.push(key);
        return {
          allowed: true,
          current: 1,
          remaining: 2,
          retryAfterSeconds: 0,
          resetAtUnixSeconds: 1000,
        };
      },
    } as never);
    const context = executionContext({
      path: '/auth/login',
      method: 'POST',
      ip: '192.0.2.20',
      body: { email: 'Owner@Example.com', password: 'secret' },
    });

    const result = await interceptor.intercept(context, handler());
    expect(result).toBeDefined();
    expect(keys.some((key) => key.includes('auth_login_ip'))).toBe(true);
    expect(keys.some((key) => key.includes('auth_login_email'))).toBe(true);
    expect(keys.join(':')).not.toContain('192.0.2.20');
    expect(keys.join(':')).not.toContain('Owner@Example.com');
    expect(keys.join(':')).not.toContain('owner@example.com');
  });

  it('bounds MFA verification by IP and challenge ticket without raw ticket material', async () => {
    const keys: string[] = [];
    const interceptor = new RateLimitInterceptor({
      consume: async (key: string) => {
        keys.push(key);
        return {
          allowed: true,
          current: 1,
          remaining: 2,
          retryAfterSeconds: 0,
          resetAtUnixSeconds: 1000,
        };
      },
    } as never);
    const ticket = 'challenge-ticket-value';
    const context = executionContext({
      path: '/auth/mfa/verify',
      method: 'POST',
      ip: '192.0.2.30',
      body: { mfaTicket: ticket, code: '123456' },
    });

    const result = await interceptor.intercept(context, handler());
    expect(result).toBeDefined();
    expect(keys.some((key) => key.includes('auth_mfa_verify_ip'))).toBe(true);
    expect(keys.some((key) => key.includes('auth_mfa_verify_ticket'))).toBe(true);
    expect(keys.join(':')).not.toContain('192.0.2.30');
    expect(keys.join(':')).not.toContain(ticket);
  });

  it('bounds payment attempt initiation by IP and verified account (SEC13-042)', async () => {
    const keys: string[] = [];
    const interceptor = new RateLimitInterceptor({
      consume: async (key: string) => {
        keys.push(key);
        return {
          allowed: true,
          current: 1,
          remaining: 2,
          retryAfterSeconds: 0,
          resetAtUnixSeconds: 1000,
        };
      },
    } as never);
    const context = executionContext({
      path: '/payments/intents',
      method: 'POST',
      ip: '192.0.2.40',
      body: { orderId: 'order-1' },
      auth: { accountId: 'account-secret-42', scope: 'customer' },
    });

    const result = await interceptor.intercept(context, handler());
    expect(result).toBeDefined();
    expect(keys.some((key) => key.includes('op_payment_attempt_ip'))).toBe(true);
    expect(keys.some((key) => key.includes('op_payment_attempt_account'))).toBe(true);
    expect(keys.join(':')).not.toContain('192.0.2.40');
    expect(keys.join(':')).not.toContain('account-secret-42');
  });

  it('scopes verification resend lanes by verified account and IP without raw identifiers', async () => {
    const keys: string[] = [];
    const interceptor = new RateLimitInterceptor({
      consume: async (key: string) => {
        keys.push(key);
        return {
          allowed: true,
          current: 1,
          remaining: 1,
          retryAfterSeconds: 0,
          resetAtUnixSeconds: 1000,
        };
      },
    } as never);
    const context = executionContext({
      path: '/auth/email/verification/resend',
      method: 'POST',
      ip: '198.51.100.20',
      auth: { accountId: 'customer-account-secret', identityId: 'identity-1', scope: 'customer' },
    });

    const result = await interceptor.intercept(context, handler());
    expect(result).toBeDefined();
    expect(keys).toHaveLength(3);
    expect(keys.some((key) => key.includes('auth_email_verification_resend_ip'))).toBe(true);
    expect(keys.some((key) => key.includes('auth_email_verification_resend_account'))).toBe(true);
    expect(keys.join(':')).not.toContain('customer-account-secret');
    expect(keys.join(':')).not.toContain('198.51.100.20');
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
