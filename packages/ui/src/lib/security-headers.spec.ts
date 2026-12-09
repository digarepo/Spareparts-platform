import { describe, expect, it } from 'vitest';

import { documentSecurityHeaders } from './security-headers';

describe('documentSecurityHeaders', () => {
  it('applies baseline headers and a CSP without inline-script exceptions', () => {
    const headers = documentSecurityHeaders('http://localhost:3001/');

    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['X-Frame-Options']).toBe('DENY');
    expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['Permissions-Policy']).toContain('camera=()');

    const csp = headers['Content-Security-Policy'];
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("frame-ancestors 'none'");
    // The API is served from the page hostname on a fixed port.
    expect(csp).toContain("connect-src 'self' http://localhost:*");
    expect(csp).toContain('img-src');
  });

  it('emits HTTPS-only directives only on TLS responses', () => {
    const plain = documentSecurityHeaders('http://localhost:3001/');
    expect(plain['Strict-Transport-Security']).toBeUndefined();
    expect(plain['Content-Security-Policy']).not.toContain('upgrade-insecure-requests');

    const secure = documentSecurityHeaders('https://shop.example.com/');
    expect(secure['Strict-Transport-Security']).toContain('max-age=');
    expect(secure['Content-Security-Policy']).toContain('upgrade-insecure-requests');
    expect(secure['Content-Security-Policy']).toContain('https://shop.example.com:*');
  });

  it('still returns a safe policy when the URL cannot be parsed', () => {
    const headers = documentSecurityHeaders('not-a-url');
    expect(headers['Content-Security-Policy']).toContain("default-src 'self'");
    expect(headers['Content-Security-Policy']).toContain("connect-src 'self'");
  });
});
