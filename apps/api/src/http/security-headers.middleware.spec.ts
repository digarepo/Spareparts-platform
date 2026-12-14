import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

import { securityHeadersMiddleware } from './security-headers.middleware';

function run(req: Partial<Request>): Map<string, string> {
  const headers = new Map<string, string>();
  const res = {
    setHeader: (name: string, value: string) => headers.set(name, value),
  } as unknown as Response;
  const next = vi.fn() as unknown as NextFunction;
  securityHeadersMiddleware(req as Request, res, next);
  expect(next).toHaveBeenCalledOnce();
  return headers;
}

describe('securityHeadersMiddleware', () => {
  it('applies baseline headers and a deny-by-default CSP', () => {
    const headers = run({ secure: false, headers: {} });

    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('X-Frame-Options')).toBe('DENY');
    expect(headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('Content-Security-Policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    );
    expect(headers.get('Strict-Transport-Security')).toBeUndefined();
  });

  it('emits HSTS only for TLS requests', () => {
    const https = run({ secure: false, headers: { 'x-forwarded-proto': 'https' } });
    expect(https.get('Strict-Transport-Security')).toContain('max-age=');

    const secureReq = run({ secure: true, headers: {} });
    expect(secureReq.get('Strict-Transport-Security')).toContain('max-age=');
  });
});
