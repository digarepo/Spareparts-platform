import { expect, test } from '@playwright/test';

/**
 * Offline connectivity state evidence.
 *
 * Connectivity loss previously had no visible representation anywhere in the
 * platform: mutations failed with generic errors and operators could not
 * distinguish stale information from fresh. The shared offline banner now
 * appears in every application shell on connectivity loss and clears on
 * recovery, without blocking interaction.
 */

test.describe('offline connectivity state', () => {
  test('banner appears on connectivity loss and clears on recovery', async ({ page, context }) => {
    await page.goto('/sign-in');
    await expect(page.getByLabel(/work email/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/you are offline/i)).toHaveCount(0);

    await context.setOffline(true);
    // The browser offline event fires when connectivity drops.
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    const banner = page.getByText(/you are offline/i);
    await expect(banner).toBeVisible();
    await expect(
      page.getByText(/changes cannot be saved until the connection returns/i),
    ).toBeVisible();

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(banner).toHaveCount(0);
  });
});
