import { describe, expect, it } from 'vitest';
import { classifyApiSurface, rateLimitPolicyForSurface } from './api-surface';

describe('API surface classification', () => {
  it('classifies protective route surfaces', () => {
    expect(classifyApiSurface('/health/ready', 'GET')).toBe('health');
    expect(classifyApiSurface('/payments/webhook/chapa', 'POST')).toBe('webhook');
    expect(classifyApiSurface('/auth/login', 'POST')).toBe('authentication');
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
});
