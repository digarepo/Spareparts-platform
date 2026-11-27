import { describe, expect, it } from 'vitest';
import { isFeatureEnabled } from './feature-gates';
import { validateWorkerRuntimeConfig } from './runtime-config';

const valid = {
  DATABASE_URL: 'postgresql://user:secret@localhost:5432/spareparts',
  REDIS_HOST: 'localhost',
  REDIS_PORT: '6379',
};

describe('worker runtime configuration and gates', () => {
  it('validates startup configuration without echoing secrets', () => {
    expect(validateWorkerRuntimeConfig(valid).redisPort).toBe(6379);
    expect(() => validateWorkerRuntimeConfig({})).toThrow('DATABASE_URL is required');
    expect(() =>
      validateWorkerRuntimeConfig({ ...valid, DATABASE_URL: 'not a secret url' }),
    ).not.toThrow('secret');
  });

  it('rejects any malformed configured feature gate during startup validation', () => {
    expect(() => validateWorkerRuntimeConfig({ ...valid, FEATURE_UNRELATED: 'yes' })).toThrow(
      'FEATURE_UNRELATED',
    );
  });

  it('enforces explicit non-semantic feature gate values', () => {
    expect(isFeatureEnabled('WORKER_RUNTIME', { FEATURE_WORKER_RUNTIME: 'true' })).toBe(true);
    expect(isFeatureEnabled('WORKER_RUNTIME', {})).toBe(false);
    expect(() => isFeatureEnabled('WORKER_RUNTIME', { FEATURE_WORKER_RUNTIME: 'yes' })).toThrow(
      'FEATURE_WORKER_RUNTIME',
    );
  });
});
