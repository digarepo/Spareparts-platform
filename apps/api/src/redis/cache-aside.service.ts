import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';

/**
 * Cache-aside helper for derived read data.
 *
 * Cache failures never change domain outcomes. Any miss, corruption, or Redis
 * error falls back to the authoritative loader. Loader errors are deliberately
 * propagated because the loader represents authoritative application behavior.
 */
@Injectable()
export class CacheAsideService {
  private readonly logger = new Logger(CacheAsideService.name);

  constructor(@Inject('REDIS_CLIENT') private readonly redis: Redis) {}

  async readThrough<T>(input: {
    key: string;
    ttlSeconds: number;
    loader: () => Promise<T>;
    encode?: (value: T) => string;
    decode?: (value: string) => T;
  }): Promise<T> {
    this.assertTtl(input.ttlSeconds);
    const encode = input.encode ?? ((value: T) => JSON.stringify(value));
    const decode = input.decode ?? ((value: string) => JSON.parse(value) as T);

    try {
      const cached = await this.redis.get(input.key);
      if (cached !== null) {
        try {
          return decode(cached);
        } catch (error) {
          this.logger.warn('Discarding undecodable cache entry', {
            error: error instanceof Error ? error.message : String(error),
          });
          await this.redis.del(input.key).catch(() => undefined);
        }
      }
    } catch (error) {
      this.logger.warn('Cache read unavailable; falling back to authoritative loader', {
        error: error instanceof Error ? error.message : String(error),
      });
    }

    const value = await input.loader();
    try {
      await this.redis.setex(input.key, input.ttlSeconds, encode(value));
    } catch (error) {
      this.logger.warn('Cache write unavailable; returning authoritative loader result', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return value;
  }

  async invalidate(key: string): Promise<void> {
    try {
      await this.redis.del(key);
    } catch (error) {
      this.logger.warn('Cache invalidation failed; relying on TTL expiry', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private assertTtl(ttlSeconds: number): void {
    if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > 86_400) {
      throw new Error('Cache TTL must be an integer between 1 and 86400 seconds');
    }
  }
}
