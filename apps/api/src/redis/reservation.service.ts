import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type Redis from 'ioredis';

export interface EphemeralReservationHandle {
  key: string;
  ownerToken: string;
  ttlMs: number;
}

/**
 * Ephemeral tenant-scoped reservation coordination primitive.
 *
 * This never represents authoritative inventory or business state. It only
 * serializes short-lived coordination around operations whose outcome must be
 * persisted in PostgreSQL before becoming customer-visible.
 */
@Injectable()
export class EphemeralReservationService {
  constructor(@Inject('REDIS_CLIENT') private readonly redis: Redis) {}

  async acquire(key: string, ttlMs: number): Promise<EphemeralReservationHandle | null> {
    this.assertTtl(ttlMs);
    const ownerToken = randomUUID();
    const result = await this.redis.set(key, ownerToken, 'PX', ttlMs, 'NX');
    return result === 'OK' ? { key, ownerToken, ttlMs } : null;
  }

  async extend(handle: EphemeralReservationHandle): Promise<boolean> {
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

  async release(handle: EphemeralReservationHandle): Promise<boolean> {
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

  private assertTtl(ttlMs: number): void {
    if (!Number.isInteger(ttlMs) || ttlMs < 100 || ttlMs > 300_000) {
      throw new Error('Reservation TTL must be an integer between 100ms and 300000ms');
    }
  }
}
