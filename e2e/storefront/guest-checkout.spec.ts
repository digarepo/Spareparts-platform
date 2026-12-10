import { expect, test } from '@playwright/test';

/**
 * TEST14-060 — storefront guest checkout e2e.
 *
 * Exercises the complete revenue-critical path in a real browser against
 * the real API and RLS-enforced database: catalog discovery, cart, guest
 * checkout, and post-order confirmation. Requires the seeded development
 * fixtures (`npm run db:seed:fixtures`) which provide the development
 * product below.
 */

const FIXTURE_PRODUCT_ID = process.env.E2E_PRODUCT_ID ?? '01K00000000000000000000012';

test.describe('guest checkout', () => {
  test('guest can discover a product, check out, and reach order confirmation', async ({
    page,
  }) => {
    // Catalog discovery: the product page renders server-side with real data.
    await page.goto(`/products/${FIXTURE_PRODUCT_ID}`);
    await expect(page.getByRole('button', { name: 'Add to cart' })).toBeVisible();

    // SSR hydration is not part of Playwright's actionability checks:
    // a click landing before hydration completes is silently lost.
    // Retry the click until the post-add state renders.
    const addButton = page.getByRole('button', { name: 'Add to cart' });
    await expect(async () => {
      if (await addButton.isVisible().catch(() => false)) {
        await addButton.click();
      }
      await expect(page.getByRole('button', { name: 'Added to cart' })).toBeVisible({
        timeout: 1_500,
      });
    }).toPass({ timeout: 20_000 });

    // Cart reflects the addition (nav badge or cart page content).
    await page.goto('/cart');
    await expect(page).toHaveURL(/\/cart/);
    await expect(page.getByRole('heading', { name: /your cart is empty/i })).toHaveCount(0);

    // Proceed to checkout.
    await page.getByRole('link', { name: /proceed to checkout/i }).click();
    await expect(page).toHaveURL(/\/checkout/);

    // Guest contact details.
    await page.locator('#fullName').fill('E2E Guest Shopper');
    await page.locator('#phone').fill('+251911234567');
    const emailField = page.locator('#email');
    if (await emailField.isVisible().catch(() => false)) {
      await emailField.fill('e2e-guest@example.com');
    }

    // Stepwise flow: contact -> shipping -> payment.
    await page.getByRole('button', { name: /continue to shipping/i }).click();

    // Delivery address (Ethiopian context: city/subCity/woreda are first-class).
    await page.locator('#street').fill('Bole Road, House 42');
    await page.locator('#city').fill('Addis Ababa');
    for (const id of ['#subCity', '#woreda', '#state']) {
      const field = page.locator(id);
      if (await field.isVisible().catch(() => false)) {
        await field.fill(id === '#subCity' ? 'Bole' : id === '#woreda' ? '03' : 'Addis Ababa');
      }
    }
    // Country is a readonly input prefilled to Ethiopia; nothing to do.

    await page.getByRole('button', { name: /review order/i }).click();

    // Payment method: cash on delivery avoids external provider dependencies.
    const cod = page.getByRole('radio', { name: /cash on delivery/i });
    if (await cod.isVisible().catch(() => false)) {
      await cod.check();
    }

    // Place the order.
    const placeOrder = page.getByRole('button', {
      name: /place order|confirm order|complete order/i,
    });
    await expect(placeOrder).toBeEnabled();
    await placeOrder.click();

    // The journey must terminate at an explicit, non-generic outcome page.
    await expect(page).toHaveURL(/checkout\/(success|failure)|orders\//, { timeout: 30_000 });
    if (page.url().includes('success') || page.url().includes('orders')) {
      await expect(page.getByText(/order/i).first()).toBeVisible();
    } else {
      test.fail(true, 'checkout terminated at failure page — inspect payment configuration');
    }
  });

  test('storefront serves core pages without client errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));

    for (const path of ['/', '/search?q=brake', '/cart']) {
      await page.goto(path);
      await expect(page.locator('body')).not.toBeEmpty();
    }
    expect(errors).toEqual([]);
  });
});
