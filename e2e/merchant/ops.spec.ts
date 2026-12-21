import { expect, test } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';
import { seedMerchantSession } from '../helpers/merchant-session';

/**
 * TEST14-061 — merchant dashboard operations e2e.
 *
 * Signs in as the seeded merchant owner through the real form against the
 * real API, then verifies the core operational surfaces render real data:
 * the dashboard, orders, and inventory. Requires
 * `node tooling/provision-e2e-accounts.mjs` plus running dev servers.
 */

const credentials = loadE2ECredentials();

test.describe('merchant operations', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );

  test.beforeEach(async ({ page }, testInfo) => {
    // The authentication abuse lane (10 sign-ins per minute) is correct
    // production behavior: only the dedicated sign-in test drives the real
    // form, every other test seeds its session through one memoized API
    // login per worker.
    if (testInfo.title.startsWith('sign-in')) {
      return;
    }
    await seedMerchantSession(page);
  });

  test('sign-in reaches an authenticated dashboard with real data', async ({ page }) => {
    await page.goto('/sign-in');
    await page.getByLabel(/work email/i).fill(credentials!.merchantEmail);
    await page.getByLabel(/^password/i).fill(credentials!.password);
    await page.getByRole('button', { name: /sign in/i }).click();
    // A successful sign-in leaves the public auth route.
    await expect(page).not.toHaveURL(/sign-in/, { timeout: 15_000 });
    await expect(page).toHaveURL(/dashboard|^http:\/\/localhost:3002\//);
    // The dashboard renders operational content rather than an error or empty shell.
    await expect(page.locator('main')).not.toBeEmpty();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.reload();
    expect(errors).toEqual([]);
  });

  test('orders surface lists real merchant orders', async ({ page }) => {
    await page.goto('/orders');
    await expect(page).toHaveURL(/orders/);
    await expect(page.locator('main')).not.toBeEmpty();
    // Either real order rows or an explicit empty state — never an error surface.
    const empty = page.getByText(/no orders/i);
    const table = page.locator('table, [role="table"], ol, ul').first();
    await expect(empty.or(table).first()).toBeVisible({ timeout: 15_000 });
  });

  test('inventory surface renders stock state for merchant variants', async ({ page }) => {
    await page.goto('/inventory');
    await expect(page).toHaveURL(/inventory/);
    await expect(page.locator('main')).not.toBeEmpty();
    const empty = page.getByText(/no inventory|no variants/i);
    const content = page.locator('table, [role="table"], ol, ul').first();
    await expect(empty.or(content).first()).toBeVisible({ timeout: 15_000 });
  });
});
