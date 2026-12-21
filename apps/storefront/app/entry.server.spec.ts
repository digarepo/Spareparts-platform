import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from './entry.server';

/**
 * CSP generation regression (staging acceptance defect: production policy
 * carried loopback-only media allowances while product media URLs were
 * cross-origin, so browsers blocked every image).
 */
describe('contentSecurityPolicy', () => {
  let originalNodeEnv: string | undefined;
  let originalTrusted: string | undefined;

  beforeEach(() => {
    originalNodeEnv = process.env.NODE_ENV;
    originalTrusted = process.env.MEDIA_TRUSTED_ORIGINS;
  });

  afterEach(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalTrusted === undefined) delete process.env.MEDIA_TRUSTED_ORIGINS;
    else process.env.MEDIA_TRUSTED_ORIGINS = originalTrusted;
  });

  it('excludes loopback sources from the production policy entirely', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.MEDIA_TRUSTED_ORIGINS;
    const policy = contentSecurityPolicy('test-nonce');
    expect(policy).not.toContain('localhost');
    expect(policy).toContain("img-src 'self' data: blob:");
    expect(policy).toContain("media-src 'self'");
    expect(policy).toContain("connect-src 'self'");
    // Same-origin filesystem-backed media needs no external entry.
    expect(policy).not.toContain('https://media.');
  });

  it('keeps loopback sources out of image sources in every environment', () => {
    for (const environment of ['production', 'development', 'test']) {
      process.env.NODE_ENV = environment;
      const policy = contentSecurityPolicy('test-nonce');
      const imgSrc = policy.split('; ').find((directive) => directive.startsWith('img-src'));
      expect(imgSrc, `img-src must be loopback-free in ${environment}`).not.toContain('localhost');
    }
  });

  it('keeps loopback connect sources in development only', () => {
    process.env.NODE_ENV = 'development';
    const policy = contentSecurityPolicy('test-nonce');
    const connectSrc = policy.split('; ').find((directive) => directive.startsWith('connect-src'));
    expect(connectSrc).toContain('http://localhost:*');
  });

  it('appends explicitly configured trusted media origins to image and media sources', () => {
    process.env.NODE_ENV = 'production';
    process.env.MEDIA_TRUSTED_ORIGINS =
      'https://cdn-media.example.com, https://img.example.net:8443';
    const policy = contentSecurityPolicy('test-nonce');
    expect(policy).toContain(
      "img-src 'self' data: blob: https://cdn-media.example.com https://img.example.net:8443",
    );
    expect(policy).toContain(
      "media-src 'self' https://cdn-media.example.com https://img.example.net:8443",
    );
    // Trusted media origins never widen script or connect surfaces.
    expect(policy).not.toContain('cdn-media.example.com; connect-src');
    expect(policy).toContain("connect-src 'self'");
  });

  it('drops malformed trusted origin entries rather than widening the policy', () => {
    process.env.NODE_ENV = 'production';
    process.env.MEDIA_TRUSTED_ORIGINS =
      'not-a-url, https://evil.example.com/path, https://user:pw@evil.example.com, *, javascript:alert(1), https://valid.example.com';
    const policy = contentSecurityPolicy('test-nonce');
    expect(policy).toContain('https://valid.example.com');
    expect(policy).not.toContain('evil.example.com');
    expect(policy).not.toContain('javascript:');
    expect(policy).not.toContain('*');
  });

  it('never carries inline-script exceptions in production', () => {
    process.env.NODE_ENV = 'production';
    const policy = contentSecurityPolicy('test-nonce');
    // style-src legitimately requires 'unsafe-inline' for runtime-injected
    // styles; the assertion targets the script surface specifically.
    expect(policy).toContain("script-src 'self' 'nonce-test-nonce'");
    expect(policy).not.toContain("script-src 'self' 'nonce-test-nonce' 'unsafe-inline'");
  });
});
