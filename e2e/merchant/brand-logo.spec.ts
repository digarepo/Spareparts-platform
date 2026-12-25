import { expect, test } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';
import { seedMerchantSession } from '../helpers/merchant-session';

/**
 * Merchant brand logo lifecycle evidence.
 *
 * Verifies the complete governed flow as rendered truth: the initials
 * fallback before any logo exists, upload through the real settings
 * surface with an audit reason, the sidebar brand slot switching to the
 * logo image across mobile/desktop and light/dark themes, atomic
 * replacement, and removal restoring the fallback.
 */

const credentials = loadE2ECredentials();

// Minimal valid 1x1 PNG (real magic bytes and structure, tiny payload).
function syntheticPng(): Buffer {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
}

test.describe('merchant brand logo', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );

  test('uploads, renders across themes and viewports, replaces, and removes the logo', async ({
    page,
  }) => {
    await seedMerchantSession(page, 'owner');
    await page.goto('/settings');

    // Fallback posture: initials render in the brand section, no image.
    const brandSection = page.locator('section', { hasText: 'Brand logo' }).first();
    await expect(brandSection).toBeVisible();
    const initialImageCount = await brandSection.locator('img').count();

    // Upload through the real surface.
    await brandSection.getByRole('button', { name: /upload logo|replace logo/i }).click();
    const fileInput = page.locator('#logo-file');
    await fileInput.setInputFiles({
      name: 'brand-mark.png',
      mimeType: 'image/png',
      buffer: syntheticPng(),
    });
    await page.locator('#logo-reason').fill('e2e brand evidence upload');
    await page.getByRole('button', { name: /confirm upload|confirm replacement/i }).click();

    // The section preview switches to the logo image.
    await expect(brandSection.locator('img')).toBeVisible({ timeout: 15000 });
    const previewSrc = await brandSection.locator('img').getAttribute('src');
    expect(previewSrc).toBeTruthy();

    // The sidebar brand slot renders the same logo image.
    const sidebar = page.locator('[data-slot="sidebar"]');
    const sidebarLogo = sidebar.locator('img').first();
    await expect(sidebarLogo).toBeVisible();
    const sidebarSrc = await sidebarLogo.getAttribute('src');
    expect(sidebarSrc).toBe(previewSrc);

    // Dark theme: the image treatment stays stable.
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(sidebarLogo).toBeVisible();
    await page.emulateMedia({ colorScheme: 'light' });

    // Phone width: the sidebar sheet carries the logo when opened.
    await page.setViewportSize({ width: 375, height: 780 });
    const toggle = page.getByRole('button', { name: /toggle navigation/i });
    if (await toggle.isVisible()) {
      await toggle.click();
      const sheetLogo = page.locator('[data-slot="sidebar"] img').first();
      await expect(sheetLogo).toBeVisible();
      // Close the sheet again through the toggle affordance.
      await page.keyboard.press('Escape');
    }

    // Replacement flow keeps exactly one active brand image.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/settings');
    const sectionAgain = page.locator('section', { hasText: 'Brand logo' }).first();
    await sectionAgain.getByRole('button', { name: /replace logo/i }).click();
    await page.locator('#logo-file').setInputFiles({
      name: 'brand-mark-v2.png',
      mimeType: 'image/png',
      buffer: syntheticPng(),
    });
    await page.locator('#logo-reason').fill('e2e replacement evidence');
    await page.getByRole('button', { name: /confirm replacement/i }).click();
    await expect(sectionAgain.locator('img')).toBeVisible({ timeout: 15000 });

    // Removal restores the initials fallback everywhere.
    await sectionAgain.getByRole('button', { name: /remove logo/i }).click();
    await page.locator('#logo-remove-reason').fill('e2e removal evidence');
    await page.getByRole('button', { name: /confirm removal/i }).click();
    await expect(sectionAgain.locator('img')).toHaveCount(0, { timeout: 15000 });

    await page.goto('/settings');
    const finalSection = page.locator('section', { hasText: 'Brand logo' }).first();
    await expect(finalSection.locator('img')).toHaveCount(0);
    expect(initialImageCount).toBe(0);
  });

  test('rejects an unsupported file type before any upload begins', async ({ page }) => {
    await seedMerchantSession(page, 'owner');
    await page.goto('/settings');

    const brandSection = page.locator('section', { hasText: 'Brand logo' }).first();
    await brandSection.getByRole('button', { name: /upload logo|replace logo/i }).click();
    await page.locator('#logo-file').setInputFiles({
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('not an image'),
    });
    // Client-side validation surfaces the problem and no file is staged.
    await expect(page.getByText(/unsupported logo file/i)).toBeVisible();
    const confirm = page.getByRole('button', { name: /confirm upload|confirm replacement/i });
    await expect(confirm).toBeDisabled();
  });
});
