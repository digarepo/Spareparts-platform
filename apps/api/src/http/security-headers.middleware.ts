import type { NextFunction, Request, Response } from 'express';

/**
 * Applies baseline security headers to every API response (SEC13-002).
 *
 * @remarks
 * The API serves JSON and media binaries only; the CSP denies framing and
 * all content loads for direct navigations. HSTS is emitted only when the
 * request arrived over TLS (directly or via a trusted `x-forwarded-proto`)
 * because browsers ignore HSTS on plaintext responses.
 */
export function securityHeadersMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  );
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  }
  next();
}
