import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import Redis from 'ioredis';
import { DistributedLockService, RedisLockUnavailableError } from './distributed-lock.service';
import { buildRedisKey } from './redis-keys';

describe('DistributedLockService integration', () => {
  const redis = new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: Number(process.env.REDIS_PORT || '6379'),
    password: process.env.REDIS_PASSWORD,
    db: Number(process.env.REDIS_TEST_DB || '15'),
  });
  const locks = new DistributedLockService(redis);

  beforeEach(async () => {
    const keys = await redis.keys('spareparts:test:lock:*');
    if (keys.length) await redis.del(...keys);
  });

  afterAll(async () => {
    await redis.quit();
  });

  it('serializes concurrent holders and releases ownership', async () => {
    const key = buildRedisKey({
      feature: 'lock',
      scope: 'platform',
      environment: 'test',
      parts: ['integration', 'serialized'],
    });

    const first = await locks.acquire(key, 1000);
    expect(first).not.toBeNull();
    expect(await locks.acquire(key, 1000)).toBeNull();

    const released = await locks.release(first!);
    expect(released).toBe(true);
    expect(await locks.acquire(key, 1000)).not.toBeNull();
  });

  it('does not release a lock owned by another token', async () => {
    const key = buildRedisKey({
      feature: 'lock',
      scope: 'platform',
      environment: 'test',
      parts: ['integration', 'ownership'],
    });
    const first = await locks.acquire(key, 1000);
    expect(first).not.toBeNull();

    const released = await locks.release({ key, ownerToken: 'wrong-owner', ttlMs: 1000 });
    expect(released).toBe(false);
    expect(await redis.exists(key)).toBe(1);
    await locks.release(first!);
  });

  it('fails bounded acquisition when another holder does not release', async () => {
    const key = buildRedisKey({
      feature: 'lock',
      scope: 'platform',
      environment: 'test',
      parts: ['integration', 'busy'],
    });
    const first = await locks.acquire(key, 1000);
    expect(first).not.toBeNull();

    await expect(
      locks.withLock(key, 500, async () => 'unreachable', { maxWaitMs: 100, retryDelayMs: 10 }),
    ).rejects.toBeInstanceOf(RedisLockUnavailableError);
    await locks.release(first!);
  });

  it('refreshes lock TTL while the owner is active', async () => {
    const key = buildRedisKey({
      feature: 'lock',
      scope: 'platform',
      environment: 'test',
      parts: ['integration', 'refresh'],
    });
    const handle = await locks.acquire(key, 500);
    expect(handle).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(await locks.refresh(handle!)).toBe(true);
    const ttl = await redis.pttl(key);
    expect(ttl).toBeGreaterThan(300);
    await locks.release(handle!);
  });
});
