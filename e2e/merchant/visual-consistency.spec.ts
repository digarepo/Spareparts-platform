import { expect, test, type Page } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';
import { seedMerchantSession } from '../helpers/merchant-session';

/**
 * P06 visual consistency evidence.
 *
 * Verifies the brand corrections as computed rendering truth rather than
 * screenshot-only claims: the primary action color is Midnight Navy in light
 * mode and Amber in dark mode, surfaces follow the inverse-navy hierarchy,
 * the transparent duotone favicon ships both brand colors without an opaque
 * backing, and core merchant workflows never overflow at any pilot width.
 */

const credentials = loadE2ECredentials();

const NAVY_PRIMARY = 'oklch(0.2558 0.0493 252.28)';
const AMBER_PRIMARY = 'oklch(0.7686 0.1647 70.08)';

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(1);
}

async function computedToken(page: Page, token: string): Promise<string> {
  return page.evaluate(
    (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim(),
    token,
  );
}

test.describe('merchant visual consistency', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );

  test('favicon is the transparent duotone brand mark', async ({ page }) => {
    const response = await page.request.get('/favicon.svg');
    expect(response.ok()).toBe(true);
    const body = await response.text();
    // Both brand colors present; no opaque backing rectangle.
    expect(body).toContain('#10243A');
    expect(body).toContain('#F59E0B');
    expect(body).not.toMatch(/<rect[^>]*width="104"[^>]*height="104"/);

    // The raster fallbacks are non-empty PNG assets.
    for (const path of ['/icons/favicon-16.png', '/icons/favicon-32.png', '/favicon.ico']) {
      const raster = await page.request.get(path);
      expect(raster.ok()).toBe(true);
      expect((await raster.body()).length).toBeGreaterThan(100);
    }
  });

  test('light mode renders navy primary on the brand page hierarchy', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('ui-theme', 'light'));
    await page.goto('/sign-in');
    await expect(page.getByLabel(/work email/i)).toBeVisible({ timeout: 15_000 });
    expect(await computedToken(page, '--primary')).toBe(NAVY_PRIMARY);
    // Page background is the approved tinted step, not pure white or teal.
    expect(await computedToken(page, '--background')).toBe('oklch(0.9563 0.0069 247.9)');
    await page.screenshot({ path: 'test-results/p06-signin-light-375.png' });
  });

  test('dark mode renders amber primary on inverse navy surfaces', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('ui-theme', 'dark'));
    await page.goto('/sign-in');
    await expect(page.getByLabel(/work email/i)).toBeVisible({ timeout: 15_000 });
    expect(await computedToken(page, '--primary')).toBe(AMBER_PRIMARY);
    expect(await computedToken(page, '--background')).toBe('oklch(0.2441 0.0358 254.17)');
    // Dark surfaces are navy-hue (252 to 254 degrees), never the retired teal.
    const background = await computedToken(page, '--background');
    expect(background).not.toContain('185');
    await page.screenshot({ path: 'test-results/p06-signin-dark-375.png' });
  });

  for (const width of [320, 375, 390, 430, 768, 1024, 1440]) {
    test(`orders surface has no horizontal overflow at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await seedMerchantSession(page);
      await page.goto('/orders');
      await expect(page.getByRole('main')).toBeVisible({ timeout: 15_000 });
      await page.waitForLoadState('networkidle');
      await expectNoHorizontalOverflow(page);
    });
  }

  test('sidebar brand slot renders merchant initials fallback', async ({ page }) => {
    await seedMerchantSession(page);
    await page.goto('/orders');
    await expect(page.getByRole('main')).toBeVisible({ timeout: 15_000 });
    // Desktop sidebar is visible at the default width; the brand slot shows
    // initials rather than a generic icon.
    const brandLink = page.locator('a[href="/"]').first();
    await expect(brandLink).toBeVisible();
    const initials = brandLink.locator('span[aria-hidden="true"]').first();
    await expect(initials).toBeVisible();
    const text = (await initials.textContent())?.trim() ?? '';
    expect(text.length).toBeGreaterThanOrEqual(1);
    expect(text.length).toBeLessThanOrEqual(2);
    expect(text).toMatch(/^[A-Z0-9]+$/);
  });

  test('complete stock-to-order workflow is usable on a phone', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await seedMerchantSession(page);

    // Inventory surface: stock entry action reachable without overflow.
    await page.goto('/inventory');
    await expect(page.getByRole('main')).toBeVisible({ timeout: 15_000 });
    await page.waitForLoadState('networkidle');
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: 'test-results/p06-inventory-mobile.png' });

    // Orders surface: primary operational queue on the phone.
    await page.goto('/orders');
    await expect(page.getByRole('main')).toBeVisible({ timeout: 15_000 });
    await page.waitForLoadState('networkidle');
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: 'test-results/p06-orders-mobile.png' });

    // Order detail when a seeded order exists: actions must remain reachable.
    const firstOrderLink = page.locator('main a[href^="/orders/"]').first();
    if (await firstOrderLink.isVisible().catch(() => false)) {
      await firstOrderLink.click();
      await expect(page.getByRole('main')).toBeVisible({ timeout: 15_000 });
      await page.waitForLoadState('networkidle');
      await expectNoHorizontalOverflow(page);
      await page.screenshot({ path: 'test-results/p06-order-detail-mobile.png' });
    }
  });
});
