import { describe, expect, it } from 'vitest';
import { assertRuntimeConfig, validateRuntimeConfig } from './runtime-config';

describe('runtime configuration validation', () => {
  it('accepts a valid local API configuration', () => {
    const result = validateRuntimeConfig({
      DATABASE_URL: 'postgresql://user:secret@localhost:5432/spareparts',
      PORT: '3000',
      REDIS_PORT: '6379',
    });
    expect(result).toEqual({ ok: true, issues: [] });
  });

  it('fails closed for missing or malformed database configuration without echoing secrets', () => {
    const missing = validateRuntimeConfig({});
    expect(missing.ok).toBe(false);
    expect(missing.issues).toContain('DATABASE_URL is required');

    const malformed = validateRuntimeConfig({ DATABASE_URL: 'not a url with secret material' });
    expect(malformed.ok).toBe(false);
    expect(malformed.issues.join(' ')).not.toContain('secret material');
  });

  it('rejects invalid ports and weak production secrets', () => {
    const result = validateRuntimeConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://user:secret@db.example:5432/spareparts',
      PORT: '0',
      REDIS_PORT: 'abc',
      JWT_ACCESS_SECRET: 'short',
      JWT_REFRESH_SECRET: 'short',
    });
    expect(result.ok).toBe(false);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        'PORT must be an integer between 1 and 65535',
        'REDIS_PORT must be an integer between 1 and 65535',
        'JWT_ACCESS_SECRET must be configured with at least 32 characters in production',
        'JWT_REFRESH_SECRET must be configured with at least 32 characters in production',
        'REDIS_HOST or REDIS_URL is required in production',
      ]),
    );
  });

  it('fails fast for invalid feature gate and rate-limit override values', () => {
    expect(() =>
      assertRuntimeConfig({
        DATABASE_URL: 'postgresql://user:secret@localhost/db',
        FEATURE_EXAMPLE: 'yes',
      }),
    ).toThrow('FEATURE_EXAMPLE');
    expect(
      validateRuntimeConfig({
        DATABASE_URL: 'postgresql://user:secret@localhost/db',
        RATE_LIMIT_WEBHOOK_PER_MINUTE: 'invalid',
      }).issues,
    ).toContain('RATE_LIMIT_WEBHOOK_PER_MINUTE must be an integer between 1 and 1000000');
  });

  it('throws an aggregate startup error without exposing configuration values', () => {
    expect(() =>
      assertRuntimeConfig({ DATABASE_URL: 'postgresql://user:super-secret@localhost/db' }),
    ).not.toThrow('super-secret');
    expect(() => assertRuntimeConfig({})).toThrow('DATABASE_URL is required');
  });
});
