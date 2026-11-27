import { describe, expect, it } from 'vitest';
import { redisOptionsFromEnv } from './redis-config';

describe('Redis runtime configuration', () => {
  it('uses safe local defaults with explicit bounded timeouts', () => {
    expect(redisOptionsFromEnv({})).toEqual({
      host: 'localhost',
      port: 6379,
      password: undefined,
      db: 0,
      connectTimeout: 2000,
      commandTimeout: 1000,
      maxRetriesPerRequest: 3,
      lazyConnect: true,
    });
  });

  it('accepts valid environment-specific configuration', () => {
    expect(
      redisOptionsFromEnv({
        REDIS_HOST: 'redis.internal',
        REDIS_PORT: '6380',
        REDIS_DB: '2',
        REDIS_CONNECT_TIMEOUT_MS: '1500',
        REDIS_COMMAND_TIMEOUT_MS: '800',
        REDIS_MAX_RETRIES_PER_REQUEST: '2',
      }),
    ).toEqual(
      expect.objectContaining({
        host: 'redis.internal',
        port: 6380,
        db: 2,
        connectTimeout: 1500,
        commandTimeout: 800,
        maxRetriesPerRequest: 2,
      }),
    );
  });

  it('parses redis URLs at the configuration boundary', () => {
    expect(redisOptionsFromEnv({ REDIS_URL: 'redis://:secret@redis.internal:6380' })).toEqual(
      expect.objectContaining({ host: 'redis.internal', port: 6380, password: 'secret' }),
    );
    expect(() => redisOptionsFromEnv({ REDIS_URL: 'http://redis.internal' })).toThrow('redis');
  });

  it('fails fast for invalid numeric configuration without exposing secret values', () => {
    expect(() => redisOptionsFromEnv({ REDIS_PORT: 'abc' })).toThrow(
      'REDIS_PORT must be an integer between 1 and 65535',
    );
    expect(() => redisOptionsFromEnv({ REDIS_DB: '99' })).toThrow(
      'REDIS_DB must be an integer between 0 and 15',
    );
  });
});
