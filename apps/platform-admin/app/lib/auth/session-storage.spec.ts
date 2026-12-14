import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getStoredAccessToken,
  storedAccessTokenExpiryMs,
  storeAuthTokens,
} from './session-storage';

function makeJwt(exp: number | null): string {
  const payload = exp === null ? {} : { exp };
  return `header.${btoa(JSON.stringify(payload))}.sig`;
}

describe('storedAccessTokenExpiryMs', () => {
  const backing = new Map<string, string>();

  beforeEach(() => {
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: (key: string) => backing.get(key) ?? null,
        setItem: (key: string, value: string) => void backing.set(key, value),
        removeItem: (key: string) => void backing.delete(key),
      },
    });
  });

  afterEach(() => {
    backing.clear();
    vi.unstubAllGlobals();
  });

  it('returns null when no token is stored', () => {
    expect(storedAccessTokenExpiryMs()).toBeNull();
    expect(getStoredAccessToken()).toBeNull();
  });

  it('decodes the exp claim into epoch milliseconds', () => {
    storeAuthTokens({ accessToken: makeJwt(1_900_000_000) });
    expect(storedAccessTokenExpiryMs()).toBe(1_900_000_000_000);
  });

  it('returns null for malformed tokens and missing claims', () => {
    storeAuthTokens({ accessToken: 'not-a-jwt' });
    expect(storedAccessTokenExpiryMs()).toBeNull();

    storeAuthTokens({ accessToken: makeJwt(null) });
    expect(storedAccessTokenExpiryMs()).toBeNull();
  });
});
