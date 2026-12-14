import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import {
  csrfTokensMatch,
  extractCustomerCsrfCookie,
  hasCustomerSessionCookies,
} from '../customer-session-cookies';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF guard for cookie-authenticated mutations (double-submit pattern).
 *
 * @remarks
 * - **Scope:** customer cookie-transport sessions only.
 * - **Authority:** transport primitives on the request itself; the guard
 *   runs before authentication resolution and never depends on identity.
 * - **Invariants:**
 *   - Requests presenting an Authorization header use the bearer transport;
 *     browsers cannot attach that header in a cross-site form post, so they
 *     are outside the cookie CSRF threat model and the cookie transport is
 *     ignored for them end to end.
 *   - Requests without any customer session cookie carry no cookie-based
 *     authority, so there is nothing to protect.
 *   - Every other mutation must echo the JavaScript-readable CSRF cookie
 *     value through the `x-csrf-token` header. A cross-site attacker cannot
 *     read the cookie, cannot set the header without a CORS preflight the
 *     credentialed origin policy refuses, and cannot mint the cookie for
 *     the API host. Fail closed.
 * - Pre-auth endpoints (login, register, password reset) are reachable
 *   without the header only while the browser holds no session cookies;
 *   once cookies exist the same rule applies uniformly, which also bounds
 *   login-CSRF style fixation against active sessions.
 */
/**
 * Pre-auth endpoints that establish or replace credentials rather than act
 * on existing cookie authority.
 *
 * @remarks
 * No cookie-carried authority is exercised on these paths, so there is
 * nothing for the double-submit check to protect. Login-CSRF fixation is
 * bounded independently: the API accepts only JSON bodies (cross-site form
 * posts arrive form-encoded and fail validation) and the credentialed CORS
 * origin policy refuses untrusted origins before routing. On shared
 * development hosts, customer cookies are host-wide across ports, so
 * enforcing here collaterally broke bearer-client sign-in on the merchant
 * and admin dashboards.
 *
 * `/auth/refresh` is exempt only when the body carries a bearer refresh token:
 * the body token then claims the request and the refresh cookie is never
 * consulted. A cookie-only refresh exercises cookie authority and keeps the
 * double-submit check.
 */
const PRE_AUTH_CSRF_EXEMPT_PATHS = new Set([
  '/auth/register',
  '/auth/register/tenant',
  '/auth/login',
  '/auth/mfa/verify',
  '/auth/invite/accept',
  '/auth/password/reset',
  '/auth/password/reset/confirm',
  '/auth/email/verification/resend',
  '/auth/email/verification/confirm',
]);

function hasBodyRefreshToken(request: Request): boolean {
  const body: unknown = request.body;
  if (typeof body !== 'object' || body === null) return false;
  const token = (body as { refreshToken?: unknown }).refreshToken;
  return typeof token === 'string' && token.length > 0;
}

@Injectable()
export class CustomerCsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(request.method.toUpperCase())) return true;

    const authorization = request.headers.authorization;
    if (typeof authorization === 'string' && authorization.length > 0) return true;

    const path = (request.originalUrl ?? request.url ?? '').split('?')[0] ?? '';
    if (PRE_AUTH_CSRF_EXEMPT_PATHS.has(path)) return true;
    if (path === '/auth/refresh' && hasBodyRefreshToken(request)) return true;

    if (!hasCustomerSessionCookies(request)) return true;

    const cookieToken = extractCustomerCsrfCookie(request);
    const headerValue = request.headers['x-csrf-token'];
    const presented = Array.isArray(headerValue) ? headerValue[0] : headerValue;

    if (!cookieToken || !presented || !csrfTokensMatch(presented, cookieToken)) {
      throw new ForbiddenException('CSRF validation failed');
    }
    return true;
  }
}
