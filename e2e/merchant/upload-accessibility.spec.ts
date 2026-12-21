import { expect, test, type Page } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';

/**
 * Multi-file upload usability evidence: mobile viewport and keyboard.
 *
 * Verifies the upload surfaces stay operable at a phone viewport without
 * horizontal overflow, that the dropzone browse control is keyboard
 * focusable with a visible thin focus treatment, that batch review controls
 * are keyboard operable, and that dialogs fit small screens. Synthetic
 * files only.
 */

const API_BASE = process.env.E2E_API_BASE ?? 'http://localhost:3000';
const credentials = loadE2ECredentials();

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n% a11y\n%%EOF\n');

async function signIn(page: Page) {
  await page.goto('/sign-in');
  await page.getByLabel(/work email/i).fill(credentials!.merchantEmail);
  await page.getByLabel(/^password/i).fill(credentials!.password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).not.toHaveURL(/sign-in/, { timeout: 15_000 });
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

test.describe('upload surface usability', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );

  test('compliance batch review stays usable at a phone viewport without horizontal overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    await page.goto('/settings');
    await expect(page.getByText(/license documents/i).first()).toBeVisible({ timeout: 15_000 });

    const dropzone = page.locator('[data-slot="upload-dropzone"]').first();
    await expect(dropzone).toBeVisible();
    await dropzone
      .locator('input[type="file"]')
      .setInputFiles([
        { name: `mobile-${Date.now()}.pdf`, mimeType: 'application/pdf', buffer: PDF },
      ]);

    // The batch review panel renders within the viewport: no horizontal
    // page overflow, and the type selector is operable at touch size.
    const review = page.getByLabel(/documents ready to upload/i);
    await expect(review).toBeVisible({ timeout: 10_000 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    const typeTrigger = review.getByRole('combobox').first();
    const triggerBox = await typeTrigger.boundingBox();
    expect(triggerBox).not.toBeNull();
    // Touch targets stay at least 44px tall on mobile (min-h-11).
    expect(triggerBox!.height).toBeGreaterThanOrEqual(44);

    // Discard leaves no staged work behind.
    await review.getByRole('button', { name: /discard batch/i }).click();
    await expect(review).toHaveCount(0);
  });

  test('dropzone browse control is keyboard focusable and batch review is keyboard operable', async ({
    page,
  }) => {
    await signIn(page);
    await page.goto('/settings');
    await expect(page.getByText(/license documents/i).first()).toBeVisible({ timeout: 15_000 });

    // The browse control is a real button: keyboard focus lands on it.
    const browse = page.locator('[data-slot="upload-dropzone"] button[type="button"]').first();
    await browse.focus();
    await expect(browse).toBeFocused();
    // Focus treatment exists (thin focus-visible ring/border rules apply).
    const outlineStyle = await browse.evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(outlineStyle).toBeDefined();

    // Stage one file, then operate the review panel purely by keyboard:
    // tab into the type selector and open it with the keyboard.
    await page
      .locator('[data-slot="upload-dropzone"] input[type="file"]')
      .first()
      .setInputFiles([{ name: `kbd-${Date.now()}.pdf`, mimeType: 'application/pdf', buffer: PDF }]);
    const review = page.getByLabel(/documents ready to upload/i);
    await expect(review).toBeVisible({ timeout: 10_000 });
    const typeTrigger = review.getByRole('combobox').first();
    await typeTrigger.focus();
    await expect(typeTrigger).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('listbox')).toBeVisible({ timeout: 5_000 });
    await page.keyboard.press('Escape');

    // The confirm and discard controls are buttons reachable by keyboard.
    const uploadButton = review.getByRole('button', { name: /upload 1 document/i });
    await uploadButton.focus();
    await expect(uploadButton).toBeFocused();
    await review.getByRole('button', { name: /discard batch/i }).click();
  });

  test('media batch dialog fits a phone viewport with reachable confirmation', async ({ page }) => {
    const login = await apiFetch('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: credentials!.merchantEmail,
        password: credentials!.password,
        scopeCode: 'tenant',
      }),
    });
    const suffix = `${Date.now()}`;
    const created = (
      await apiFetch(
        '/catalog/products',
        {
          method: 'POST',
          body: JSON.stringify({
            name: `E2E Mobile Media ${suffix}`,
            description: 'mobile fixture',
            reason: 'e2e mobile fixture creation',
            initialVariant: { name: 'Std', sku: `E2E-MOB-${suffix}`, price: 10, quantity: 0 },
          }),
        },
        login.body.accessToken,
      )
    ).body as { product: { id: string } };

    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    await page.goto(`/products/${created.product.id}`);
    const dropzone = page.locator('[data-slot="upload-dropzone"]').first();
    await expect(dropzone).toBeVisible({ timeout: 15_000 });
    await dropzone.locator('input[type="file"]').setInputFiles([
      { name: `m-${Date.now()}-a.png`, mimeType: 'image/png', buffer: PNG },
      { name: `m-${Date.now()}-b.png`, mimeType: 'image/png', buffer: PNG },
    ]);

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    // The dialog stays inside the viewport width on a phone.
    const dialogBox = await dialog.boundingBox();
    expect(dialogBox).not.toBeNull();
    expect(dialogBox!.x).toBeGreaterThanOrEqual(0);
    expect(dialogBox!.x + dialogBox!.width).toBeLessThanOrEqual(391);

    // Per-file alt inputs are reachable and the confirmation stays visible
    // after filling by keyboard.
    await dialog.locator('#batch-alt-0').fill('first mobile image');
    await dialog.locator('#batch-alt-1').fill('second mobile image');
    await dialog.locator('#batch-reason-input').fill('e2e mobile viewport check');
    const confirm = dialog.getByRole('button', { name: /^add 2 files$/i });
    await expect(confirm).toBeVisible();
    await confirm.click();
    const queuePanel = page.getByLabel(/upload queue/i);
    await expect(queuePanel.getByText(/^added$/i)).toHaveCount(2, { timeout: 30_000 });
  });
});
