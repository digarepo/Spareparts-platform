import { expect, test } from '@playwright/test';

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required; run tooling/verify-production-media.mjs`);
  }
  return value;
}

const httpsPort = process.env.PRODUCTION_ACCEPTANCE_HTTPS_PORT ?? '18443';
const merchantHost = process.env.PRODUCTION_ACCEPTANCE_MERCHANT_HOST ?? 'merchant.diga.lan';
const merchantBase = `https://${merchantHost}:${httpsPort}`;

const fixture = {
  email: requiredEnv('PRODUCTION_MERCHANT_EMAIL'),
  password: requiredEnv('PRODUCTION_MERCHANT_PASSWORD'),
  productId: requiredEnv('PRODUCTION_MERCHANT_PRODUCT_ID'),
};

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/**
 * Production-shaped merchant upload acceptance.
 *
 * The browser drives the production-built merchant dashboard bundle (nginx
 * static image behind the Caddy edge) through a real sign-in and a multi-file
 * batch upload. Transfers terminate inside the production API container using
 * the filesystem storage adapter, exactly as a deployed environment runs.
 */
test.describe('production merchant upload acceptance', () => {
  test('production-built merchant app completes a multi-file batch against the production API', async ({
    page,
  }) => {
    await page.goto(`${merchantBase}/sign-in`);
    await expect(page.getByLabel(/work email/i)).toBeVisible({ timeout: 20_000 });
    await page.getByLabel(/work email/i).fill(fixture.email);
    await page.getByLabel(/^password/i).fill(fixture.password);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).not.toHaveURL(/sign-in/, { timeout: 20_000 });

    await page.goto(`${merchantBase}/products/${fixture.productId}`);
    // The gallery list only renders once media exists; the empty product
    // shows the upload surface on its own.
    const dropzone = page.locator('[data-slot="upload-dropzone"]');
    await expect(dropzone).toBeVisible({ timeout: 20_000 });
    await expect(page.getByLabel(/product media gallery/i)).toHaveCount(0);

    // The dropzone lives on the product page itself; selecting files opens
    // the batch governance dialog with per-file alt text and one reason.
    const fileA = { name: 'production-alpha.png', mimeType: 'image/png', buffer: PNG };
    const fileB = { name: 'production-beta.png', mimeType: 'image/png', buffer: PNG };
    await dropzone.locator('input[type="file"]').setInputFiles([fileA, fileB]);

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await dialog
      .getByLabel(/alt text/i)
      .nth(0)
      .fill('production alpha alt');
    await dialog
      .getByLabel(/alt text/i)
      .nth(1)
      .fill('production beta alt');
    await dialog.locator('#batch-reason-input').fill('production acceptance batch upload');
    await dialog.getByRole('button', { name: 'Add 2 files' }).click();

    await expect(page.getByText('2 of 2 added')).toBeVisible({ timeout: 30_000 });
    const gallery = page.getByLabel(/product media gallery/i);
    await expect(gallery).toBeVisible({ timeout: 20_000 });
    await expect(gallery.locator('li')).toHaveCount(2, { timeout: 20_000 });
    await expect(gallery.locator('li').first()).toContainText('production alpha alt');
    await expect(gallery.locator('li').first()).toContainText('Primary');

    // The filesystem storage adapter serves the uploaded bytes back through
    // the edge: the gallery thumbnails must actually decode.
    const thumbnails = gallery.locator('img');
    expect(await thumbnails.count()).toBeGreaterThan(0);
    for (const image of await thumbnails.all()) {
      await expect
        .poll(async () => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
        .toBeGreaterThan(0);
    }
  });
});
