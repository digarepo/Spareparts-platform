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
        RATE_LIMIT_AUTH_PASSWORD_RESET_REQUEST_PER_MINUTE: '0',
      }).issues,
    ).toEqual(
      expect.arrayContaining([
        'RATE_LIMIT_WEBHOOK_PER_MINUTE must be an integer between 1 and 1000000',
        'RATE_LIMIT_AUTH_PASSWORD_RESET_REQUEST_PER_MINUTE must be an integer between 1 and 1000000',
      ]),
    );
  });

  it('requires deployed application URLs, object storage, and resend credentials outside development', () => {
    const result = validateRuntimeConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://user:secret@db.example:5432/spareparts',
      REDIS_HOST: 'redis.example',
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      JWT_REFRESH_SECRET: 'b'.repeat(32),
      MAIL_PROVIDER: 'resend',
    });

    expect(result.ok).toBe(false);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        'RESEND_API_KEY is required when MAIL_PROVIDER=resend outside development',
        'MAIL_FROM is required when MAIL_PROVIDER=resend outside development',
        'MEDIA_S3_BUCKET is required outside development unless MEDIA_STORAGE_PROVIDER=filesystem is explicitly configured',
        'MERCHANT_DASHBOARD_URL is required outside development',
        'PLATFORM_ADMIN_URL is required outside development',
        'STOREFRONT_URL is required outside development',
        'MEDIA_PUBLIC_BASE_URL is required outside development for S3 media storage',
      ]),
    );
  });

  it('accepts a complete deployed configuration and rejects malformed public URLs', () => {
    const deployed = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://user:secret@db.example:5432/spareparts',
      REDIS_HOST: 'redis.example',
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      JWT_REFRESH_SECRET: 'b'.repeat(32),
      MAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 'resend-key',
      MAIL_FROM: 'orders@example.com',
      MEDIA_S3_BUCKET: 'spareparts-media',
      MEDIA_PUBLIC_BASE_URL: 'https://media.example.com',
      MERCHANT_DASHBOARD_URL: 'https://merchant.example.com',
      PLATFORM_ADMIN_URL: 'https://admin.example.com',
      STOREFRONT_URL: 'https://shop.example.com',
    };
    expect(validateRuntimeConfig(deployed)).toEqual({ ok: true, issues: [] });

    const malformed = validateRuntimeConfig({
      ...deployed,
      MERCHANT_DASHBOARD_URL: 'merchant.example.com',
      PLATFORM_ADMIN_URL: 'ftp://admin.example.com',
      STOREFRONT_URL: 'not a url',
      MEDIA_PUBLIC_BASE_URL: 'not a url',
    });
    expect(malformed.ok).toBe(false);
    expect(malformed.issues).toEqual(
      expect.arrayContaining([
        'MERCHANT_DASHBOARD_URL must be an absolute http or https URL',
        'PLATFORM_ADMIN_URL must be an absolute http or https URL',
        'STOREFRONT_URL must be an absolute http or https URL',
        'MEDIA_PUBLIC_BASE_URL must be an absolute http or https URL',
      ]),
    );
  });

  it('keeps local development zero-config when resend and object storage are absent', () => {
    for (const nodeEnv of [undefined, 'development', 'test']) {
      const result = validateRuntimeConfig({
        ...(nodeEnv ? { NODE_ENV: nodeEnv } : {}),
        DATABASE_URL: 'postgresql://user:secret@localhost:5432/spareparts',
        MAIL_PROVIDER: 'resend',
      });
      expect(result).toEqual({ ok: true, issues: [] });
    }
  });

  it('throws an aggregate startup error without exposing configuration values', () => {
    expect(() =>
      assertRuntimeConfig({ DATABASE_URL: 'postgresql://user:super-secret@localhost/db' }),
    ).not.toThrow('super-secret');
    expect(() => assertRuntimeConfig({})).toThrow('DATABASE_URL is required');
  });

  it('accepts explicit filesystem media storage in production with strong secret and persistent root', () => {
    const result = validateRuntimeConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://user:secret@db.example:5432/spareparts',
      REDIS_HOST: 'redis.example',
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      JWT_REFRESH_SECRET: 'b'.repeat(32),
      MEDIA_STORAGE_PROVIDER: 'filesystem',
      MEDIA_UPLOAD_SECRET: 'c'.repeat(32),
      MEDIA_STORAGE_ROOT: '/var/lib/spareparts/media',
      API_PUBLIC_URL: 'https://api.example.com',
      MERCHANT_DASHBOARD_URL: 'https://merchant.example.com',
      PLATFORM_ADMIN_URL: 'https://admin.example.com',
      STOREFRONT_URL: 'https://shop.example.com',
    });
    expect(result.issues.filter((issue) => issue.includes('MEDIA'))).toEqual([]);
  });
  it('rejects filesystem media storage in production without explicit secret and root', () => {
    const result = validateRuntimeConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://user:secret@db.example:5432/spareparts',
      REDIS_HOST: 'redis.example',
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      JWT_REFRESH_SECRET: 'b'.repeat(32),
      MEDIA_STORAGE_PROVIDER: 'filesystem',
      MERCHANT_DASHBOARD_URL: 'https://merchant.example.com',
      PLATFORM_ADMIN_URL: 'https://admin.example.com',
      STOREFRONT_URL: 'https://shop.example.com',
    });
    expect(result.ok).toBe(false);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        'MEDIA_UPLOAD_SECRET of at least 32 characters is required when MEDIA_STORAGE_PROVIDER=filesystem outside development',
        'MEDIA_STORAGE_ROOT is required when MEDIA_STORAGE_PROVIDER=filesystem outside development (must map to a persistent volume)',
      ]),
    );
    // Filesystem upload URLs are same-origin through the `/api` proxy, so no
    // public API base URL is required of operators at all.
    expect(
      result.issues.some((issue) => issue.includes('API_PUBLIC_URL')),
    ).toBe(false);
  });
});
