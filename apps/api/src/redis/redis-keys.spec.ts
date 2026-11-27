import { describe, expect, it } from 'vitest';
import {
  buildRedisKey,
  checkoutIdempotencyKey,
  providerEventLockKey,
  redisEnvironment,
} from './redis-keys';

describe('Redis key policy', () => {
  it('builds environment-aware tenant-scoped keys', () => {
    expect(
      buildRedisKey({
        feature: 'idempotency',
        scope: 'tenant',
        tenantId: 'tenant-1',
        environment: 'test',
        parts: ['order_create', 'customer-1', 'client-key', 'cart-1'],
      }),
    ).toBe('spareparts:test:idempotency:tenant:tenant-1:order_create:customer-1:client-key:cart-1');
  });

  it('requires tenant identity for tenant-scoped keys', () => {
    expect(() =>
      buildRedisKey({ feature: 'cache', scope: 'tenant', environment: 'test', parts: ['x'] }),
    ).toThrow('tenantId is required');
  });

  it('rejects tenant identity on platform keys', () => {
    expect(() =>
      buildRedisKey({
        feature: 'lock',
        scope: 'platform',
        tenantId: 'tenant-1',
        environment: 'test',
        parts: ['x'],
      }),
    ).toThrow('tenantId is not allowed');
  });

  it('hashes unsafe client-controlled segments instead of embedding them', () => {
    const key = checkoutIdempotencyKey({
      tenantId: 'tenant-1',
      customerId: 'customer-1',
      clientKey: 'client:key with sensitive/freeform text',
      cartId: 'cart-1',
      environment: 'test',
    });

    expect(key).toContain('spareparts:test:idempotency:tenant:tenant-1:order_create:customer-1:h_');
    expect(key).not.toContain('sensitive/freeform');
    expect(key.length).toBeLessThan(180);
  });

  it('builds platform provider-event lock keys', () => {
    expect(
      providerEventLockKey({ provider: 'chapa', providerEventId: 'evt-1', environment: 'test' }),
    ).toBe('spareparts:test:lock:platform:payment-webhook:chapa:evt-1');
  });

  it('uses a bounded explicit environment segment', () => {
    expect(redisEnvironment({ NODE_ENV: 'test' } as NodeJS.ProcessEnv)).toBe('test');
  });
});
