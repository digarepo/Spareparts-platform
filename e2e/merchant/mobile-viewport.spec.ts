import { expect, test, type Page } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';
import { seedMerchantSession } from '../helpers/merchant-session';

/**
 * Mobile viewport usability sweep.
 *
 * Mobile operators must be able to use the primary workflows without
 * horizontal scrolling or obscured actions. Each assertion verifies the
 * document never overflows the viewport width and primary controls remain
 * visible at a phone-class viewport.
 */

const credentials = loadE2ECredentials();
const MOBILE = { width: 375, height: 812 };

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(1);
}

test.describe('merchant mobile viewport', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );
  test.use({ viewport: MOBILE });

  test('sign-in is usable without horizontal overflow', async ({ page }) => {
    await page.goto('/sign-in');
    await expect(page.getByLabel(/work email/i)).toBeVisible({ timeout: 15_000 });
    await expectNoHorizontalOverflow(page);
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
  });

  test('orders list is usable without horizontal overflow', async ({ page }) => {
    await seedMerchantSession(page);
    await page.goto('/orders');
    await expect(page.getByRole('main')).toBeVisible({ timeout: 15_000 });
    // Data tables switch to card layout on mobile; either way no overflow.
    await page.waitForLoadState('networkidle');
    await expectNoHorizontalOverflow(page);
  });

  test('products list is usable without horizontal overflow', async ({ page }) => {
    await seedMerchantSession(page);
    await page.goto('/products');
    await expect(page.getByRole('main')).toBeVisible({ timeout: 15_000 });
    await page.waitForLoadState('networkidle');
    await expectNoHorizontalOverflow(page);
  });
});
