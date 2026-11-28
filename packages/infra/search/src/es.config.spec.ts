import { describe, expect, it } from 'vitest';
import { validateSearchInfrastructureConfig } from './es.config';

describe('search infrastructure configuration', () => {
  it('uses explicit bounded defaults for local development', () => {
    expect(validateSearchInfrastructureConfig({})).toEqual({
      node: 'http://localhost:9200',
      requestTimeoutMs: 5000,
      maxRetries: 1,
      productAlias: 'spareparts-products',
    });
  });

  it('fails fast for invalid URLs and unbounded retry/timeout values', () => {
    expect(() =>
      validateSearchInfrastructureConfig({ ELASTICSEARCH_URL: 'ftp://invalid' }),
    ).toThrow('http or https');
    expect(() => validateSearchInfrastructureConfig({ ELASTICSEARCH_TIMEOUT_MS: '20' })).toThrow(
      'ELASTICSEARCH_TIMEOUT_MS',
    );
    expect(() => validateSearchInfrastructureConfig({ ELASTICSEARCH_MAX_RETRIES: '9' })).toThrow(
      'ELASTICSEARCH_MAX_RETRIES',
    );
  });
});
