import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';

export interface RateLimitPolicy {
  limit: number;
  windowSeconds: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  current: number;
  remaining: number;
  retryAfterSeconds: number;
  resetAtUnixSeconds: number;
}

/**
 * Redis fixed-window rate-limit primitive.
 *
 * The primitive only returns/consume decisions. HTTP mapping and route policy
 * selection live at the API boundary. Redis failures are deliberately not
 * swallowed here because security-sensitive callers must fail closed.
 */
@Injectable()
export class RateLimitService {
  constructor(@Inject('REDIS_CLIENT') private readonly redis: Redis) {}

  async consume(key: string, policy: RateLimitPolicy): Promise<RateLimitDecision> {
    this.assertPolicy(policy);
    const result = (await this.redis.eval(
      `local current = redis.call("incr", KEYS[1])
       if current == 1 then
         redis.call("expire", KEYS[1], ARGV[2])
       end
       local ttl = redis.call("ttl", KEYS[1])
       return {current, ttl}`,
      1,
      key,
      '1',
      String(policy.windowSeconds),
    )) as [number, number];

    const current = Number(result[0]);
    const ttl = Math.max(0, Number(result[1]));
    const allowed = current <= policy.limit;
    return {
      allowed,
      current,
      remaining: Math.max(0, policy.limit - current),
      retryAfterSeconds: allowed ? 0 : ttl || policy.windowSeconds,
      resetAtUnixSeconds: Math.floor(Date.now() / 1000) + (ttl || policy.windowSeconds),
    };
  }

  private assertPolicy(policy: RateLimitPolicy): void {
    if (!Number.isInteger(policy.limit) || policy.limit < 1 || policy.limit > 1_000_000) {
      throw new Error('Rate limit must be an integer between 1 and 1000000');
    }
    if (
      !Number.isInteger(policy.windowSeconds) ||
      policy.windowSeconds < 1 ||
      policy.windowSeconds > 86_400
    ) {
      throw new Error('Rate-limit window must be an integer between 1 and 86400 seconds');
    }
  }
}
