/**
 * Customer browser-session client state (cookie transport).
 *
 * @remarks
 * - **Invariants:** customer credentials live exclusively in HttpOnly
 *   cookies. This module never sees, stores, or exposes tokens, and it
 *   never writes to web storage. Everything here is non-secret metadata:
 *   the access-credential expiry instant (for proactive refresh) and the
 *   double-submit CSRF token (which is not a session credential).
 * - **Memory only:** state is per-page-load. A reload re-resolves the
 *   session through `/auth/validate`; the cookie jar is the durable
 *   transport and needs no JavaScript mirror.
 * - **Legacy cleanup:** pre-cookie-transport builds stored bearer tokens in
 *   web storage under `sf.accessToken`/`sf.refreshToken`. Those keys are
 *   purged eagerly so upgrading browsers cannot retain credentials.
 */

const LEGACY_TOKEN_KEYS = ['sf.accessToken', 'sf.refreshToken'] as const;

/** Both cookie-name postures: production uses the `__Host-` prefix. */
const CSRF_COOKIE_NAMES = ['spareparts_customer_csrf', '__Host-spareparts_customer_csrf'];

interface CustomerSessionMetadata {
  accessTokenExpiresAtMs: number | null;
  csrfToken: string | null;
}

let activeSession: CustomerSessionMetadata | null = null;
let credentialGeneration = 0;

function browserAvailable(): boolean {
  return typeof window !== 'undefined';
}

/** Removes bearer-token keys written by pre-cookie-transport builds. */
export function purgeLegacyCustomerTokenStorage(): void {
  if (!browserAvailable()) return;
  try {
    for (const store of [window.sessionStorage, window.localStorage]) {
      for (const key of LEGACY_TOKEN_KEYS) {
        store.removeItem(key);
      }
    }
  } catch {
    // Storage unavailable — nothing to purge.
  }
}

/**
 * Records non-secret session metadata after a cookie-transport
 * authentication response.
 */
export function noteCustomerSession(metadata: {
  accessTokenExpiresAtMs: number | null;
  csrfToken?: string | null;
}): void {
  if (!browserAvailable()) return;
  purgeLegacyCustomerTokenStorage();
  activeSession = {
    accessTokenExpiresAtMs: metadata.accessTokenExpiresAtMs,
    csrfToken: metadata.csrfToken ?? activeSession?.csrfToken ?? null,
  };
}

/** Clears all local session metadata and purges any legacy token storage. */
export function clearCustomerSessionState(): void {
  credentialGeneration += 1;
  activeSession = null;
  purgeLegacyCustomerTokenStorage();
}

/**
 * Monotonic generation used to invalidate async refresh completions that
 * race with a sign-out.
 */
export function customerAuthCredentialGeneration(): number {
  return credentialGeneration;
}

/** True when this page load has an established customer session. */
export function hasActiveCustomerSession(): boolean {
  if (!browserAvailable()) return false;
  return activeSession !== null;
}

/** Epoch milliseconds when the cookie-held access credential expires. */
export function customerSessionExpiryMs(): number | null {
  if (!browserAvailable()) return null;
  return activeSession?.accessTokenExpiresAtMs ?? null;
}

function readCsrfCookie(): string | null {
  if (!browserAvailable()) return null;
  const entries = document.cookie.split(';');
  for (const name of CSRF_COOKIE_NAMES) {
    for (const entry of entries) {
      const eq = entry.indexOf('=');
      if (eq <= 0) continue;
      if (entry.slice(0, eq).trim() !== name) continue;
      const value = entry.slice(eq + 1).trim();
      if (value) return value;
    }
  }
  return null;
}

/**
 * Returns the double-submit CSRF token for cookie-authenticated mutations.
 *
 * @remarks Memory is preferred; the JavaScript-readable CSRF cookie is the
 * recovery path after a page reload. The token is not a credential — its
 * secrecy requirements are exactly those of the double-submit pattern.
 */
export function getCustomerCsrfToken(): string | null {
  if (!browserAvailable()) return null;
  return activeSession?.csrfToken ?? readCsrfCookie();
}

/**
 * True when the browser holds the CSRF cookie, which means a cookie-session
 * may exist and resolution is worth a network round trip. Absence proves no
 * cookie session was ever established on this browser (or it expired),
 * because the CSRF cookie lifetime matches the refresh credential.
 */
export function customerSessionCookiesPresent(): boolean {
  if (!browserAvailable()) return false;
  if (activeSession !== null) return true;
  return readCsrfCookie() !== null;
}

// Purge legacy bearer-token storage as soon as the module loads in a
// browser, before any other auth logic runs.
purgeLegacyCustomerTokenStorage();
