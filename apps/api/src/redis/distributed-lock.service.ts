import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type Redis from 'ioredis';

export class RedisLockUnavailableError extends Error {
  constructor(key: string) {
    super(`Distributed lock unavailable: ${key}`);
    this.name = 'RedisLockUnavailableError';
  }
}

export interface RedisLockHandle {
  key: string;
  ownerToken: string;
  ttlMs: number;
}

/**
 * Bounded Redis coordination primitive.
 *
 * Locks serialize duplicate concurrent processing only. They never replace
 * PostgreSQL transactions, constraints, or provider-event inbox authority.
 */
@Injectable()
export class DistributedLockService {
  private readonly logger = new Logger(DistributedLockService.name);

  constructor(@Inject('REDIS_CLIENT') private readonly redis: Redis) {}

  async acquire(key: string, ttlMs: number): Promise<RedisLockHandle | null> {
    this.assertTtl(ttlMs);
    const ownerToken = randomUUID();
    const result = await this.redis.set(key, ownerToken, 'PX', ttlMs, 'NX');
    return result === 'OK' ? { key, ownerToken, ttlMs } : null;
  }

  async refresh(handle: RedisLockHandle): Promise<boolean> {
    const result = await this.redis.eval(
      `if redis.call("get", KEYS[1]) == ARGV[1] then
         return redis.call("pexpire", KEYS[1], ARGV[2])
       end
       return 0`,
      1,
      handle.key,
      handle.ownerToken,
      String(handle.ttlMs),
    );
    return Number(result) === 1;
  }

  async release(handle: RedisLockHandle): Promise<boolean> {
    const result = await this.redis.eval(
      `if redis.call("get", KEYS[1]) == ARGV[1] then
         return redis.call("del", KEYS[1])
       end
       return 0`,
      1,
      handle.key,
      handle.ownerToken,
    );
    return Number(result) === 1;
  }

  async withLock<T>(
    key: string,
    ttlMs: number,
    operation: () => Promise<T>,
    options: { maxWaitMs?: number; retryDelayMs?: number } = {},
  ): Promise<T> {
    const maxWaitMs = options.maxWaitMs ?? 1500;
    const retryDelayMs = options.retryDelayMs ?? 25;
    const deadline = Date.now() + maxWaitMs;
    let handle: RedisLockHandle | null = null;

    while (Date.now() <= deadline) {
      handle = await this.acquire(key, ttlMs);
      if (handle) break;
      await sleep(retryDelayMs);
    }

    if (!handle) throw new RedisLockUnavailableError(key);

    const refreshInterval = setInterval(
      () => {
        void this.refresh(handle).catch((error) => {
          this.logger.warn('Distributed lock refresh failed', {
            key: handle.key,
            error: error instanceof Error ? error.message : String(error),
          });
        });
      },
      Math.max(100, Math.floor(handle.ttlMs / 2)),
    );
    refreshInterval.unref();

    try {
      return await operation();
    } finally {
      clearInterval(refreshInterval);
      try {
        await this.release(handle);
      } catch (error) {
        this.logger.warn('Distributed lock release failed', {
          key: handle.key,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  private assertTtl(ttlMs: number): void {
    if (!Number.isInteger(ttlMs) || ttlMs < 100 || ttlMs > 120_000) {
      throw new Error('Distributed lock TTL must be an integer between 100ms and 120000ms');
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
