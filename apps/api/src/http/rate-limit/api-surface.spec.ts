import { describe, expect, it } from 'vitest';
import {
  authRecoveryRateLimitPolicyForRoute,
  authRecoveryRateLimitRouteForPath,
  classifyApiSurface,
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
    expect(authRecoveryRateLimitRouteForPath('/auth/password/reset', 'POST')).toBe(
      'password_reset_request',
    );
    expect(authRecoveryRateLimitRouteForPath('/auth/password/reset/confirm/', 'POST')).toBe(
      'password_reset_confirm',
    );
    expect(authRecoveryRateLimitRouteForPath('/auth/email/verification/resend', 'POST')).toBe(
      'email_verification_resend',
    );
    expect(authRecoveryRateLimitRouteForPath('/auth/email/verification/confirm', 'POST')).toBe(
      'email_verification_confirm',
    );
    expect(authRecoveryRateLimitRouteForPath('/AUTH/PASSWORD/RESET', 'POST')).toBe(
      'password_reset_request',
    );
    expect(
      authRecoveryRateLimitRouteForPath('/auth/email/verification/confirm', 'GET'),
    ).toBeUndefined();
    expect(authRecoveryRateLimitRouteForPath('/auth/login', 'POST')).toBeUndefined();
  });

  it('uses strict bounded recovery defaults and validates operational overrides', () => {
    expect(
      authRecoveryRateLimitPolicyForRoute('password_reset_request', {} as NodeJS.ProcessEnv),
    ).toEqual({ limit: 3, windowSeconds: 60 });
    expect(
      authRecoveryRateLimitPolicyForRoute('email_verification_resend', {
        RATE_LIMIT_AUTH_EMAIL_VERIFICATION_RESEND_PER_MINUTE: '7',
      } as NodeJS.ProcessEnv),
    ).toEqual({ limit: 7, windowSeconds: 60 });
    expect(() =>
      authRecoveryRateLimitPolicyForRoute('password_reset_confirm', {
        RATE_LIMIT_AUTH_PASSWORD_RESET_CONFIRM_PER_MINUTE: '0',
      } as NodeJS.ProcessEnv),
    ).toThrow('RATE_LIMIT_AUTH_PASSWORD_RESET_CONFIRM_PER_MINUTE');
  });
});
