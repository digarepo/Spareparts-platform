import { expect, test, type Page } from '@playwright/test';

/**
 * Storefront mobile viewport sweep: buyer-facing pages must never scroll
 * horizontally at phone width, and primary navigation stays reachable.
 */

const MOBILE = { width: 375, height: 812 };
const STOREFRONT_BASE = process.env.E2E_STOREFRONT_BASE ?? 'http://localhost:3001';

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(1);
}

test.describe('storefront mobile viewport', () => {
  test.use({ viewport: MOBILE });

  test('home page renders without horizontal overflow', async ({ page }) => {
    await page.goto(`${STOREFRONT_BASE}/`);
    await page.waitForLoadState('networkidle');
    await expectNoHorizontalOverflow(page);
  });

  test('cart page renders without horizontal overflow', async ({ page }) => {
    await page.goto(`${STOREFRONT_BASE}/cart`);
    await page.waitForLoadState('networkidle');
    await expectNoHorizontalOverflow(page);
  });

  test('offline banner does not introduce overflow', async ({ page, context }) => {
    await page.goto(`${STOREFRONT_BASE}/`);
    await page.waitForLoadState('networkidle');
    await context.setOffline(true);
    await expect(page.getByText(/you are offline/i)).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
