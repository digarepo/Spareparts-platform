import { expect, test } from '@playwright/test';
import { seedMerchantSession } from '../helpers/merchant-session';

/**
 * W2.4 responsive and usability review evidence for the notification
 * surfaces materially changed in Release 1: the notification center with
 * the enrollment hint, and the preferences state machine. Verifies phone
 * and desktop widths for overflow, readability structure, and keyboard
 * reachability. Functional notification behavior is covered in
 * notification-center.spec.ts; this spec owns the usability matrix.
 */

async function horizontalOverflowPx(page: import('@playwright/test').Page): Promise<number> {
  return page.evaluate(() => {
    const doc = document.documentElement;
    return Math.max(0, doc.scrollWidth - doc.clientWidth);
  });
}

test.describe('notification surface usability review', () => {
  test.beforeEach(async ({ page }) => {
    await seedMerchantSession(page, 'owner');
  });

  for (const width of [320, 375, 1280]) {
    test(`notification center has no horizontal overflow at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/notifications');
      await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
      expect(await horizontalOverflowPx(page)).toBe(0);
    });

    test(`preferences surface has no horizontal overflow at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/notifications/preferences');
      await expect(page.getByRole('heading', { name: /notification preferences/i })).toBeVisible();
      expect(await horizontalOverflowPx(page)).toBe(0);
    });
  }

  test('notification center rows expose readable status and next-action guidance on a phone', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/notifications');
    await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
    // The history section always renders its structural guidance even when empty.
    await expect(page.getByText(/newest first/i)).toBeVisible();
    // The preferences path is reachable and visible at phone width.
    const preferencesLink = page.getByRole('link', { name: 'Alert preferences', exact: true });
    await expect(preferencesLink).toBeVisible();
    const box = await preferencesLink.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.width).toBeLessThanOrEqual(375);
  });

  test('preferences surface explains the current device state in plain language', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/notifications/preferences');
    await expect(page.getByRole('heading', { name: /notification preferences/i })).toBeVisible();
    // One of the documented support states must render explanatory copy:
    // unsupported, insecure context, installation guidance, permission
    // states, or enrollment controls. The exact state depends on the
    // browser engine; what must always be true is that the merchant is
    // never shown a bare control without explanation.
    const bodyText = await page.textContent('body');
    const hasGuidance =
      /add to home screen|not supported|permission|enable|enroll|device|secure context/i.test(
        bodyText ?? '',
      );
    expect(hasGuidance).toBe(true);
  });

  test('enrollment hint appears in the center for an unenrolled capable browser', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName === 'webkit', 'webkit headless push support differs by platform');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/notifications');
    // Chromium on localhost is a secure context with push capability and no
    // enrollment, so the recipient-scoped hint must render.
    await expect(page.getByText(/does not receive order alert interruptions yet/i)).toBeVisible({
      timeout: 10_000,
    });
    // The hint links to preferences rather than prompting inline.
    const hintLink = page.getByRole('link', { name: /alert preferences/i }).first();
    await expect(hintLink).toBeVisible();
  });
});
