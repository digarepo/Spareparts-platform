import type { Page } from '@playwright/test';
import { loadE2ECredentials } from './e2e-env';

/**
 * Merchant session seeding for browser suites.
 *
 * The authentication abuse lane bounds `/auth/login` to a small per-minute
 * budget per client address — correct protective behavior that makes
 * repeated UI sign-ins across a suite impossible. These specs verify upload
 * and governance behavior, not the sign-in form, so they authenticate once
 * per worker through the real login API and seed the session keys the
 * merchant application reads (sessionStorage `pa.accessToken` /
 * `pa.refreshToken`) before the app boots.
 */

const API_BASE = process.env.E2E_API_BASE ?? 'http://localhost:3000';

let memoizedTokens: Promise<{ accessToken: string; refreshToken?: string }> | undefined;

/** Authenticates once per worker process through the real login API. */
export function merchantApiTokens(): Promise<{ accessToken: string; refreshToken?: string }> {
  if (!memoizedTokens) {
    const credentials = loadE2ECredentials();
    if (!credentials) {
      throw new Error('e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs');
    }
    memoizedTokens = fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: credentials.merchantEmail,
        password: credentials.password,
        scopeCode: 'tenant',
      }),
    }).then(async (response) => {
      const body = (await response.json()) as { accessToken?: string; refreshToken?: string };
      if (!response.ok || !body.accessToken) {
        memoizedTokens = undefined;
        throw new Error(`merchant login failed with status ${response.status}`);
      }
      return { accessToken: body.accessToken, refreshToken: body.refreshToken };
    });
  }
  return memoizedTokens;
}

/**
 * Seeds an authenticated merchant session ahead of the application boot.
 * Navigation must happen after this call.
 */
export async function seedMerchantSession(page: Page): Promise<string> {
  const tokens = await merchantApiTokens();
  await page.addInitScript(
    ({ accessToken, refreshToken }) => {
      try {
        window.sessionStorage.setItem('pa.accessToken', accessToken);
        if (refreshToken) window.sessionStorage.setItem('pa.refreshToken', refreshToken);
      } catch {
        // Session storage is unavailable on about:blank in some engines; the
        // init script re-runs on every navigation anyway.
      }
    },
    { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken },
  );
  return tokens.accessToken;
}
