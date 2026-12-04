// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';

import {
  accessTokenExpiryMs,
  activateCustomerAccessToken,
  clearStoredCustomerAuthTokens,
  getActiveCustomerAccessToken,
  getStoredAccessToken,
  getStoredRefreshToken,
  storeCustomerAuthTokens,
} from './session-storage';

function tokenWithExpiry(exp: number): string {
  const encode = (value: object) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode({ alg: 'none' })}.${encode({ exp })}.${'signature'.repeat(5)}`;
}

describe('customer auth session storage', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    clearStoredCustomerAuthTokens();
  });

  it('stores the token pair in session storage rather than persistent local storage', () => {
    storeCustomerAuthTokens({ accessToken: 'access-token', refreshToken: 'refresh-token' });

    expect(getStoredAccessToken()).toBe('access-token');
    expect(getStoredRefreshToken()).toBe('refresh-token');
    expect(window.sessionStorage.getItem('sf.accessToken')).toBe('access-token');
    expect(window.sessionStorage.getItem('sf.refreshToken')).toBe('refresh-token');
    expect(window.localStorage.getItem('sf.accessToken')).toBeNull();
  });

  it('removes the legacy persistent access token instead of migrating it', () => {
    window.localStorage.setItem('sf.accessToken', 'legacy-token');

    expect(getStoredAccessToken()).toBeNull();
    expect(window.localStorage.getItem('sf.accessToken')).toBeNull();
  });

  it('tracks the active token independently from stored credentials', () => {
    expect(getActiveCustomerAccessToken()).toBeNull();
    activateCustomerAccessToken('active-token');
    expect(getActiveCustomerAccessToken()).toBe('active-token');

    clearStoredCustomerAuthTokens();
    expect(getActiveCustomerAccessToken()).toBeNull();
  });

  it('decodes access-token expiry and fails closed for malformed tokens', () => {
    expect(accessTokenExpiryMs(tokenWithExpiry(1_700_000_000))).toBe(1_700_000_000_000);
    expect(accessTokenExpiryMs('not-a-jwt')).toBeNull();
  });
});
