// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';

import {
  clearCustomerSessionState,
  customerAuthCredentialGeneration,
  customerSessionCookiesPresent,
  customerSessionExpiryMs,
  getCustomerCsrfToken,
  hasActiveCustomerSession,
  noteCustomerSession,
  purgeLegacyCustomerTokenStorage,
} from './session-storage';

describe('customer session client state (cookie transport)', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    document.cookie.split(';').forEach((entry) => {
      const name = entry.split('=')[0]?.trim();
      if (!name) return;
      // Prefixed cookies can only be overwritten with the Secure attribute.
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; Secure`;
    });
    clearCustomerSessionState();
  });

  it('never writes session state to web storage', () => {
    noteCustomerSession({ accessTokenExpiresAtMs: Date.now() + 900_000, csrfToken: 'csrf-value' });

    expect(hasActiveCustomerSession()).toBe(true);
    expect(window.sessionStorage.length).toBe(0);
    expect(window.localStorage.length).toBe(0);
  });

  it('purges legacy bearer-token keys from both storage areas', () => {
    window.sessionStorage.setItem('sf.accessToken', 'legacy-access');
    window.sessionStorage.setItem('sf.refreshToken', 'legacy-refresh');
    window.localStorage.setItem('sf.accessToken', 'legacy-access');
    window.localStorage.setItem('sf.refreshToken', 'legacy-refresh');

    purgeLegacyCustomerTokenStorage();

    expect(window.sessionStorage.getItem('sf.accessToken')).toBeNull();
    expect(window.sessionStorage.getItem('sf.refreshToken')).toBeNull();
    expect(window.localStorage.getItem('sf.accessToken')).toBeNull();
    expect(window.localStorage.getItem('sf.refreshToken')).toBeNull();
  });

  it('purges legacy token keys when a session is established', () => {
    window.sessionStorage.setItem('sf.accessToken', 'legacy-access');
    window.localStorage.setItem('sf.refreshToken', 'legacy-refresh');

    noteCustomerSession({ accessTokenExpiresAtMs: Date.now() + 900_000 });

    expect(window.sessionStorage.getItem('sf.accessToken')).toBeNull();
    expect(window.localStorage.getItem('sf.refreshToken')).toBeNull();
  });

  it('tracks non-secret expiry metadata in memory', () => {
    const expiresAt = Date.now() + 600_000;
    noteCustomerSession({ accessTokenExpiresAtMs: expiresAt });

    expect(customerSessionExpiryMs()).toBe(expiresAt);

    clearCustomerSessionState();
    expect(customerSessionExpiryMs()).toBeNull();
    expect(hasActiveCustomerSession()).toBe(false);
  });

  it('preserves the CSRF token across expiry-only metadata updates', () => {
    noteCustomerSession({ accessTokenExpiresAtMs: Date.now() + 900_000, csrfToken: 'csrf-stable' });
    noteCustomerSession({ accessTokenExpiresAtMs: Date.now() + 900_000 });

    expect(getCustomerCsrfToken()).toBe('csrf-stable');
  });

  it('recovers the CSRF token from the JavaScript-readable cookie after memory loss', () => {
    document.cookie = 'spareparts_customer_csrf=cookie-csrf-value; path=/';

    expect(getCustomerCsrfToken()).toBe('cookie-csrf-value');
    expect(customerSessionCookiesPresent()).toBe(true);
  });

  it('reads the prefixed production CSRF cookie name as well', () => {
    // The `__Host-` prefix requires Secure; jsdom enforces the same rule.
    document.cookie = '__Host-spareparts_customer_csrf=prefixed-csrf; path=/; Secure';

    expect(getCustomerCsrfToken()).toBe('prefixed-csrf');
  });

  it('reports session-cookie presence only through the CSRF marker or active memory', () => {
    expect(customerSessionCookiesPresent()).toBe(false);
    noteCustomerSession({ accessTokenExpiresAtMs: Date.now() + 900_000 });
    expect(customerSessionCookiesPresent()).toBe(true);
  });

  it('invalidates async generations on clear', () => {
    const before = customerAuthCredentialGeneration();
    clearCustomerSessionState();
    expect(customerAuthCredentialGeneration()).toBe(before + 1);
  });
});
