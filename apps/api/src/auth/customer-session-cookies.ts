import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Response } from 'express';

/**
 * Customer browser-session cookie transport.
 *
 * @remarks
 * - **Scope:** customer browser sessions only; merchant/platform dashboards
 *   and API clients remain on the bearer transport.
 * - **Authority:** this module owns cookie names, attributes, parsing, and
 *   serialization for the customer session cookies.
 * - **Invariants:**
 *   - Access and refresh credentials travel in HttpOnly cookies, never in
 *     JavaScript-readable storage.
 *   - The CSRF cookie is intentionally JavaScript-readable (double-submit
 *     pattern); it is not a session credential.
 *   - Production posture uses Secure cookies with the `__Host-` prefix
 *     (host-only, Path=/, no Domain). Plain HTTP local development cannot
 *     hold Secure cookies, so the prefix and flag relax together outside
 *     production — the names differ, which is deliberate: a deployment can
 *     never accidentally share cookies across postures.
 * - **Configuration:**
 *   - `CUSTOMER_AUTH_COOKIE_SECURE` — `true`/`false`; defaults to true in
 *     production, false otherwise.
 *   - `CUSTOMER_AUTH_COOKIE_SAMESITE` — `lax` (default), `strict`, or
 *     `none`. `none` requires secure cookies and exists for deployments
 *     whose storefront origin is a different site than the API origin.
 */

export interface CustomerCookieConfig {
  secure: boolean;
  sameSite: 'lax' | 'strict' | 'none';
  names: { access: string; refresh: string; csrf: string };
}

/** Access cookie lifetime matches the 15-minute access-token TTL. */
export const CUSTOMER_ACCESS_COOKIE_MAX_AGE_MS = 15 * 60 * 1000;
/** Refresh/CSRF cookie lifetime matches the 7-day session lifetime. */
export const CUSTOMER_REFRESH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const BASE_NAMES = {
  access: 'spareparts_customer_access',
  refresh: 'spareparts_customer_refresh',
  csrf: 'spareparts_customer_csrf',
} as const;

export function customerCookieConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): CustomerCookieConfig {
  const explicitSecure = env.CUSTOMER_AUTH_COOKIE_SECURE?.trim().toLowerCase();
  const secure =
    explicitSecure === 'true' || explicitSecure === 'false'
      ? explicitSecure === 'true'
      : env.NODE_ENV === 'production';

  const rawSameSite = (env.CUSTOMER_AUTH_COOKIE_SAMESITE ?? 'lax').trim().toLowerCase();
  const sameSite =
    rawSameSite === 'strict' || rawSameSite === 'none' ? rawSameSite : ('lax' as const);

  const prefix = secure ? '__Host-' : '';
  return {
    secure,
    sameSite,
    names: {
      access: `${prefix}${BASE_NAMES.access}`,
      refresh: `${prefix}${BASE_NAMES.refresh}`,
      csrf: `${prefix}${BASE_NAMES.csrf}`,
    },
  };
}

/**
 * Parses a Cookie request header into a name/value map.
 *
 * @remarks The values are percent-decoded defensively; malformed pairs are
 * ignored rather than throwing. Cookie names in this system are fixed and
 * credential values are JWTs or hex tokens, so no exotic decoding applies.
 */
export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const pair of header.split(';')) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    if (!name) continue;
    const raw = pair.slice(eq + 1).trim();
    try {
      out[name] = decodeURIComponent(raw);
    } catch {
      out[name] = raw;
    }
  }
  return out;
}

/** Minimal structural view of a request carrying HTTP headers. */
export interface CookieCarrier {
  headers: { cookie?: string | string[] | undefined };
}

function cookiesOf(request: CookieCarrier): Record<string, string> {
  const header = request.headers.cookie;
  return parseCookieHeader(Array.isArray(header) ? header.join(';') : header);
}

/** Reads the customer access credential cookie, when present. */
export function extractCustomerAccessCookie(request: CookieCarrier): string | null {
  return cookiesOf(request)[customerCookieConfigFromEnv().names.access] ?? null;
}

/** Reads the customer refresh credential cookie, when present. */
export function extractCustomerRefreshCookie(request: CookieCarrier): string | null {
  return cookiesOf(request)[customerCookieConfigFromEnv().names.refresh] ?? null;
}

/** Reads the JavaScript-readable double-submit CSRF cookie, when present. */
export function extractCustomerCsrfCookie(request: CookieCarrier): string | null {
  return cookiesOf(request)[customerCookieConfigFromEnv().names.csrf] ?? null;
}

/** True when the request carries any customer session credential cookie. */
export function hasCustomerSessionCookies(request: CookieCarrier): boolean {
  return (
    extractCustomerAccessCookie(request) !== null || extractCustomerRefreshCookie(request) !== null
  );
}

/** Generates a new double-submit CSRF token. Not a session credential. */
export function generateCsrfToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Issues the customer session cookies on an authentication response.
 *
 * @remarks All cookies are host-only (no Domain attribute) with Path=/.
 * Credential cookies are HttpOnly; the CSRF cookie is readable by design.
 */
export function setCustomerSessionCookies(
  response: Response,
  tokens: { accessToken: string; refreshToken: string; csrfToken: string },
): void {
  const config = customerCookieConfigFromEnv();
  const shared = {
    secure: config.secure,
    sameSite: config.sameSite,
    path: '/',
  } as const;
  response.cookie(config.names.access, tokens.accessToken, {
    ...shared,
    httpOnly: true,
    maxAge: CUSTOMER_ACCESS_COOKIE_MAX_AGE_MS,
  });
  response.cookie(config.names.refresh, tokens.refreshToken, {
    ...shared,
    httpOnly: true,
    maxAge: CUSTOMER_REFRESH_COOKIE_MAX_AGE_MS,
  });
  response.cookie(config.names.csrf, tokens.csrfToken, {
    ...shared,
    httpOnly: false,
    maxAge: CUSTOMER_REFRESH_COOKIE_MAX_AGE_MS,
  });
}

/**
 * Rotates only the credential cookies on refresh. The CSRF token is stable
 * for the session lifetime so concurrent tabs cannot invalidate each other.
 */
export function rotateCustomerCredentialCookies(
  response: Response,
  tokens: { accessToken: string; refreshToken: string },
): void {
  const config = customerCookieConfigFromEnv();
  const shared = {
    secure: config.secure,
    sameSite: config.sameSite,
    path: '/',
    httpOnly: true,
  } as const;
  response.cookie(config.names.access, tokens.accessToken, {
    ...shared,
    maxAge: CUSTOMER_ACCESS_COOKIE_MAX_AGE_MS,
  });
  response.cookie(config.names.refresh, tokens.refreshToken, {
    ...shared,
    maxAge: CUSTOMER_REFRESH_COOKIE_MAX_AGE_MS,
  });
}

/**
 * Reissues the stable CSRF cookie with a fresh lifetime.
 *
 * @remarks The value never rotates mid-session: concurrent tabs share the
 * cookie jar, and rotating would let one tab invalidate another's
 * double-submit copy. Reissuance only extends the expiry so the token
 * lives exactly as long as the refresh credential.
 */
export function reissueCustomerCsrfCookie(response: Response, csrfToken: string): void {
  const config = customerCookieConfigFromEnv();
  response.cookie(config.names.csrf, csrfToken, {
    secure: config.secure,
    sameSite: config.sameSite,
    path: '/',
    httpOnly: false,
    maxAge: CUSTOMER_REFRESH_COOKIE_MAX_AGE_MS,
  });
}

/** Expires every customer session cookie on logout or revocation. */
export function clearCustomerSessionCookies(response: Response): void {
  const config = customerCookieConfigFromEnv();
  const shared = {
    secure: config.secure,
    sameSite: config.sameSite,
    path: '/',
  } as const;
  response.clearCookie(config.names.access, shared);
  response.clearCookie(config.names.refresh, shared);
  response.clearCookie(config.names.csrf, shared);
}

/**
 * Timing-safe equality for CSRF token comparison.
 *
 * @remarks Lengths are compared through the same primitive by hashing both
 * sides into fixed-length digests first, so a length mismatch cannot early-
 * exit the comparison.
 */
export function csrfTokensMatch(presented: string, expected: string): boolean {
  // SHA-256 normalizes both sides to fixed-length digests so the comparison
  // timing cannot leak length information.
  const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();
  return timingSafeEqual(digest(presented), digest(expected));
}
