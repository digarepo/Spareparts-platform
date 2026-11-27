import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import Redis from 'ioredis';
import { CacheAsideService } from './cache-aside.service';
import { EphemeralReservationService } from './reservation.service';
import { RateLimitService } from './rate-limit.service';
import { buildRedisKey, reservationKey, tenantCacheKey } from './redis-keys';

describe('Redis coordination primitives integration', () => {
  const redis = new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: Number(process.env.REDIS_PORT || '6379'),
    password: process.env.REDIS_PASSWORD,
    db: Number(process.env.REDIS_TEST_DB || '15'),
  });
  const rateLimit = new RateLimitService(redis);
  const reservations = new EphemeralReservationService(redis);
  const cache = new CacheAsideService(redis);

  beforeEach(async () => {
    for (const pattern of [
      'spareparts:test:ratelimit:*',
      'spareparts:test:reservation:*',
      'spareparts:test:cache:*',
    ]) {
      const keys = await redis.keys(pattern);
      if (keys.length) await redis.del(...keys);
    }
  });

  afterAll(async () => {
    await redis.quit();
  });

  it('consumes fixed-window rate limits and returns explicit denial', async () => {
    const key = buildRedisKey({
      feature: 'ratelimit',
      scope: 'platform',
      environment: 'test',
      parts: ['integration', 'fixed-window'],
    });
    const first = await rateLimit.consume(key, { limit: 2, windowSeconds: 30 });
    const second = await rateLimit.consume(key, { limit: 2, windowSeconds: 30 });
    const third = await rateLimit.consume(key, { limit: 2, windowSeconds: 30 });

    expect(first.allowed).toBe(true);
    expect(second.allowed).toBe(true);
    expect(third.allowed).toBe(false);
    expect(third.current).toBe(3);
    expect(third.retryAfterSeconds).toBeGreaterThan(0);
    expect(await redis.ttl(key)).toBeGreaterThan(0);
  });

  it('acquires, extends, and safely releases ephemeral reservations', async () => {
    const key = reservationKey({
      tenantId: 'tenant-1',
      resourceType: 'checkout-coordination',
      resourceId: 'cart-1',
      environment: 'test',
    });
    const handle = await reservations.acquire(key, 500);
    expect(handle).not.toBeNull();
    expect(await reservations.acquire(key, 500)).toBeNull();
    expect(await reservations.extend(handle!)).toBe(true);
    expect(await reservations.release({ ...handle!, ownerToken: 'wrong' })).toBe(false);
    expect(await reservations.release(handle!)).toBe(true);
  });

  it('falls back to authoritative loader on cache miss and reuses derived values', async () => {
    const key = tenantCacheKey({
      tenantId: 'tenant-1',
      cacheName: 'integration-test',
      subjectId: 'subject-1',
      environment: 'test',
    });
    let loads = 0;
    const loader = async () => {
      loads += 1;
      return { value: 'derived' };
    };

    await expect(cache.readThrough({ key, ttlSeconds: 30, loader })).resolves.toEqual({
      value: 'derived',
    });
    await expect(cache.readThrough({ key, ttlSeconds: 30, loader })).resolves.toEqual({
      value: 'derived',
    });
    expect(loads).toBe(1);
  });

  it('discards corrupted cache entries and recomputes from authority', async () => {
    const key = tenantCacheKey({
      tenantId: 'tenant-1',
      cacheName: 'integration-test',
      subjectId: 'corrupt',
      environment: 'test',
    });
    await redis.set(key, 'not-json');
    await expect(
      cache.readThrough({ key, ttlSeconds: 30, loader: async () => ({ repaired: true }) }),
    ).resolves.toEqual({ repaired: true });
  });
});
