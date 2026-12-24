import { describe, expect, it } from 'vitest';
import {
  authAbuseRateLimitPolicyForRoute,
  authAbuseRateLimitRouteForPath,
  classifyApiSurface,
  operationalAbuseRateLimitPolicyForRoute,
  operationalAbuseRateLimitRouteForPath,
  rateLimitPolicyForSurface,
} from './api-surface';

describe('API surface classification', () => {
  it('classifies protective route surfaces', () => {
    expect(classifyApiSurface('/health/ready', 'GET')).toBe('health');
    expect(classifyApiSurface('/payments/webhook/chapa', 'POST')).toBe('webhook');
    expect(classifyApiSurface('/auth/login', 'POST')).toBe('authentication');
    expect(classifyApiSurface('/AUTH/LOGIN', 'POST')).toBe('authentication');
    expect(classifyApiSurface('/payments/reconciliation/run', 'POST')).toBe('platform');
    expect(classifyApiSurface('/fulfillments/123', 'PATCH')).toBe('tenant');
    expect(classifyApiSurface('/catalog/products', 'GET')).toBe('public_read');
    expect(classifyApiSurface('/search/products', 'GET')).toBe('public_read');
    expect(classifyApiSurface('/admin/search/reindex', 'POST')).toBe('platform');
    expect(classifyApiSurface('/orders/123', 'GET')).toBe('customer');
  });

  it('uses explicit bounded policies and valid operational overrides', () => {
    expect(rateLimitPolicyForSurface('authentication', {} as NodeJS.ProcessEnv)).toEqual({
      limit: 30,
      windowSeconds: 60,
    });
    expect(
      rateLimitPolicyForSurface('webhook', {
        RATE_LIMIT_WEBHOOK_PER_MINUTE: '900',
      } as NodeJS.ProcessEnv),
    ).toEqual({ limit: 900, windowSeconds: 60 });
    expect(() =>
      rateLimitPolicyForSurface('webhook', {
        RATE_LIMIT_WEBHOOK_PER_MINUTE: 'invalid',
      } as NodeJS.ProcessEnv),
    ).toThrow('RATE_LIMIT_WEBHOOK_PER_MINUTE');
  });

  it('classifies strict authentication recovery lanes only for their POST routes', () => {
    expect(authAbuseRateLimitRouteForPath('/auth/login', 'POST')).toBe('login');
    expect(authAbuseRateLimitRouteForPath('/auth/mfa/verify', 'POST')).toBe('mfa_verify');
    expect(authAbuseRateLimitRouteForPath('/auth/password/reset', 'POST')).toBe(
      'password_reset_request',
    );
    expect(authAbuseRateLimitRouteForPath('/auth/password/reset/confirm/', 'POST')).toBe(
      'password_reset_confirm',
    );
    expect(authAbuseRateLimitRouteForPath('/auth/email/verification/resend', 'POST')).toBe(
      'email_verification_resend',
    );
    expect(authAbuseRateLimitRouteForPath('/auth/email/verification/confirm', 'POST')).toBe(
      'email_verification_confirm',
    );
    expect(authAbuseRateLimitRouteForPath('/AUTH/PASSWORD/RESET', 'POST')).toBe(
      'password_reset_request',
    );
    expect(
      authAbuseRateLimitRouteForPath('/auth/email/verification/confirm', 'GET'),
    ).toBeUndefined();
    expect(authAbuseRateLimitRouteForPath('/auth/login', 'GET')).toBeUndefined();
  });

  it('uses strict bounded abuse defaults and validates operational overrides', () => {
    expect(authAbuseRateLimitPolicyForRoute('login', {} as NodeJS.ProcessEnv)).toEqual({
      limit: 10,
      windowSeconds: 60,
    });
    expect(
      authAbuseRateLimitPolicyForRoute('mfa_verify', {
        RATE_LIMIT_AUTH_MFA_VERIFY_PER_MINUTE: '6',
      } as NodeJS.ProcessEnv),
    ).toEqual({ limit: 6, windowSeconds: 60 });
    expect(
      authAbuseRateLimitPolicyForRoute('password_reset_request', {} as NodeJS.ProcessEnv),
    ).toEqual({ limit: 3, windowSeconds: 60 });
    expect(
      authAbuseRateLimitPolicyForRoute('email_verification_resend', {
        RATE_LIMIT_AUTH_EMAIL_VERIFICATION_RESEND_PER_MINUTE: '7',
      } as NodeJS.ProcessEnv),
    ).toEqual({ limit: 7, windowSeconds: 60 });
    expect(() =>
      authAbuseRateLimitPolicyForRoute('password_reset_confirm', {
        RATE_LIMIT_AUTH_PASSWORD_RESET_CONFIRM_PER_MINUTE: '0',
      } as NodeJS.ProcessEnv),
    ).toThrow('RATE_LIMIT_AUTH_PASSWORD_RESET_CONFIRM_PER_MINUTE');
  });
});

describe('operational abuse lanes (SEC13-040/041/042)', () => {
  it('classifies only the guarded routes and methods', () => {
    expect(operationalAbuseRateLimitRouteForPath('/search', 'GET')).toBe('search_read');
    expect(operationalAbuseRateLimitRouteForPath('/search/products', 'GET')).toBe('search_read');
    expect(operationalAbuseRateLimitRouteForPath('/search', 'POST')).toBeUndefined();
    expect(operationalAbuseRateLimitRouteForPath('/carts/session', 'POST')).toBe('cart_mutation');
    expect(operationalAbuseRateLimitRouteForPath('/carts/lines', 'PUT')).toBe('cart_mutation');
    expect(operationalAbuseRateLimitRouteForPath('/carts', 'GET')).toBeUndefined();
    expect(operationalAbuseRateLimitRouteForPath('/checkout', 'POST')).toBe('checkout_attempt');
    expect(operationalAbuseRateLimitRouteForPath('/checkout/abc/status', 'GET')).toBeUndefined();
    expect(operationalAbuseRateLimitRouteForPath('/payments/intents', 'POST')).toBe(
      'payment_attempt',
    );
    expect(operationalAbuseRateLimitRouteForPath('/payments/sessions', 'POST')).toBe(
      'payment_attempt',
    );
    expect(operationalAbuseRateLimitRouteForPath('/payments/intents', 'GET')).toBeUndefined();
  });

  it('classifies staff credential recovery lanes only for their POST routes', () => {
    expect(
      operationalAbuseRateLimitRouteForPath(
        '/admin/staff/01J4Z3K8W0XNV4EZ2GQP8W0XNV/password/reset',
        'POST',
      ),
    ).toBe('staff_password_reset');
    expect(
      operationalAbuseRateLimitRouteForPath(
        '/admin/staff/01J4Z3K8W0XNV4EZ2GQP8W0XNV/mfa/reset',
        'POST',
      ),
    ).toBe('staff_mfa_reset');
    expect(
      operationalAbuseRateLimitRouteForPath(
        '/admin/staff/01J4Z3K8W0XNV4EZ2GQP8W0XNV/sessions/revoke',
        'POST',
      ),
    ).toBe('staff_session_revoke');
    expect(
      operationalAbuseRateLimitRouteForPath(
        '/admin/staff/01J4Z3K8W0XNV4EZ2GQP8W0XNV/password/reset',
        'GET',
      ),
    ).toBeUndefined();
    expect(operationalAbuseRateLimitRouteForPath('/admin/staff', 'POST')).toBeUndefined();
    expect(
      operationalAbuseRateLimitRouteForPath('/admin/staff/password/reset', 'POST'),
    ).toBeUndefined();
  });

  it('bounds staff recovery lanes strictly and validates operational overrides', () => {
    expect(
      operationalAbuseRateLimitPolicyForRoute('staff_password_reset', {} as NodeJS.ProcessEnv),
    ).toEqual({ limit: 5, windowSeconds: 60 });
    expect(
      operationalAbuseRateLimitPolicyForRoute('staff_mfa_reset', {} as NodeJS.ProcessEnv),
    ).toEqual({ limit: 5, windowSeconds: 60 });
    expect(
      operationalAbuseRateLimitPolicyForRoute('staff_session_revoke', {} as NodeJS.ProcessEnv),
    ).toEqual({ limit: 10, windowSeconds: 60 });
    expect(
      operationalAbuseRateLimitPolicyForRoute('staff_password_reset', {
        RATE_LIMIT_STAFF_PASSWORD_RESET_PER_MINUTE: '3',
      } as NodeJS.ProcessEnv),
    ).toEqual({ limit: 3, windowSeconds: 60 });
    expect(
      operationalAbuseRateLimitRouteForPath(
        '/admin/order-event-deliveries/01JAW0SJ9Z8G5M5T8B0Y6Z4R6N/replay',
        'POST',
      ),
    ).toBe('order_event_replay');
    expect(
      operationalAbuseRateLimitPolicyForRoute('order_event_replay', {} as NodeJS.ProcessEnv),
    ).toEqual({ limit: 10, windowSeconds: 60 });
  });

  it('uses strict defaults and operational env overrides', () => {
    expect(operationalAbuseRateLimitPolicyForRoute('search_read', {} as NodeJS.ProcessEnv)).toEqual(
      {
        limit: 60,
        windowSeconds: 60,
      },
    );
    expect(
      operationalAbuseRateLimitPolicyForRoute('checkout_attempt', {} as NodeJS.ProcessEnv),
    ).toEqual({
      limit: 10,
      windowSeconds: 60,
    });
    expect(
      operationalAbuseRateLimitPolicyForRoute('payment_attempt', {
        RATE_LIMIT_PAYMENT_ATTEMPT_PER_MINUTE: '5',
      } as NodeJS.ProcessEnv),
    ).toEqual({ limit: 5, windowSeconds: 60 });
    expect(() =>
      operationalAbuseRateLimitPolicyForRoute('cart_mutation', {
        RATE_LIMIT_CART_MUTATION_PER_MINUTE: '0',
      } as NodeJS.ProcessEnv),
    ).toThrow('RATE_LIMIT_CART_MUTATION_PER_MINUTE');
  });
});
