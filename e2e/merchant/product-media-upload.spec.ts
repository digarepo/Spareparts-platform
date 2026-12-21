import { expect, test } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';

/**
 * Merchant product media multi-file browser e2e.
 *
 * Arranges a draft product through production request surfaces, then drives
 * the real media section in Chromium: multi-file selection opens the batch
 * dialog, each image carries its own alt text, one governance reason covers
 * the batch, and the upload queue transfers every file direct-to-storage
 * before attaching it. Gallery evidence is verified per file. Synthetic PNG
 * bytes only — never real imagery.
 */

const API_BASE = process.env.E2E_API_BASE ?? 'http://localhost:3000';
const credentials = loadE2ECredentials();

// Minimal valid 1x1 PNG (real magic bytes and structure, tiny payload).
function syntheticPng(): Buffer {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
}

async function apiFetch(
  path: string,
  init?: RequestInit,
  token?: string,
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

test.describe('merchant product media multi-file upload', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );

  test('uploads a two-image batch with per-file alt text into the gallery', async ({ page }) => {
    const login = await apiFetch('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: credentials!.merchantEmail,
        password: credentials!.password,
        scopeCode: 'tenant',
      }),
    });
    const token = login.body.accessToken;
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const created = (
      await apiFetch(
        '/catalog/products',
        {
          method: 'POST',
          body: JSON.stringify({
            name: `E2E Media Brake Rotor ${suffix}`,
            description: 'Media browser fixture',
            reason: 'e2e media fixture creation',
            initialVariant: { name: 'Standard', sku: `E2E-MED-${suffix}`, price: 150, quantity: 0 },
          }),
        },
        token,
      )
    ).body as { product: { id: string } };
    const productId = created.product.id;

    await page.goto('/sign-in');
    await page.getByLabel(/work email/i).fill(credentials!.merchantEmail);
    await page.getByLabel(/^password/i).fill(credentials!.password);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).not.toHaveURL(/sign-in/, { timeout: 15_000 });

    await page.goto(`/products/${productId}`);
    const dropzone = page.locator('[data-slot="upload-dropzone"]').first();
    await expect(dropzone).toBeVisible({ timeout: 15_000 });

    const stamp = Date.now();
    const firstAlt = `Front angle ${stamp}`;
    const secondAlt = `Rear angle ${stamp}`;
    await dropzone.locator('input[type="file"]').setInputFiles([
      { name: `e2e-media-${stamp}-front.png`, mimeType: 'image/png', buffer: syntheticPng() },
      { name: `e2e-media-${stamp}-rear.png`, mimeType: 'image/png', buffer: syntheticPng() },
    ]);

    // The batch dialog lists both files and demands alt text per image.
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await expect(dialog.getByText(`e2e-media-${stamp}-front.png`)).toBeVisible();
    await expect(dialog.getByText(`e2e-media-${stamp}-rear.png`)).toBeVisible();

    await dialog.locator('#batch-alt-0').fill(firstAlt);
    await dialog.locator('#batch-alt-1').fill(secondAlt);
    await dialog.locator('#batch-reason-input').fill('e2e batch media upload verification');
    await dialog.getByRole('button', { name: /^add 2 files$/i }).click();

    // Both files finish through the queue with honest completion states;
    // the media surface reports attached media as Added.
    const queuePanel = page.getByLabel(/upload queue/i);
    await expect(queuePanel.getByText(/^added$/i)).toHaveCount(2, { timeout: 30_000 });

    // Gallery evidence: both images attached with their own alt text.
    await expect(page.getByText(firstAlt)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(secondAlt)).toBeVisible({ timeout: 15_000 });
  });
});
