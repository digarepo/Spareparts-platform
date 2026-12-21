import { expect, test, type Page } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';

/**
 * Merchant product media batch acceptance evidence.
 *
 * Drives the real multi-file surface in Chromium against running dev
 * servers: maximum-count mixed-format batches, deterministic gallery
 * ordering under scrambled completion order, partial batch failure with
 * independent retry, interrupted and expired-target recovery without
 * duplicate records, cancellation, and progress/aggregate controls.
 * Synthetic 1x1 images only — never real imagery. PNG padding markers are
 * trailing bytes after valid image data so individual transfers can be
 * identified in route interception without inspecting server internals.
 */

const API_BASE = process.env.E2E_API_BASE ?? 'http://localhost:3000';
const credentials = loadE2ECredentials();

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAAaADAAQAAAABAAAAAQAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAQABAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8A/Syiiiv5XP4rP//Z',
  'base64',
);
const WEBP = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');

function padded(base: Buffer, marker: string): Buffer {
  return Buffer.concat([base, Buffer.from(marker)]);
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

async function merchantToken(): Promise<string> {
  const { body } = await apiFetch('/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      email: credentials!.merchantEmail,
      password: credentials!.password,
      scopeCode: 'tenant',
    }),
  });
  return body.accessToken;
}

async function arrangeProduct(token: string, label: string): Promise<string> {
  const suffix = `${Date.now()}${Math.floor(Math.random() * 100000)}`;
  const created = (
    await apiFetch(
      '/catalog/products',
      {
        method: 'POST',
        body: JSON.stringify({
          name: `E2E ${label} ${suffix}`,
          description: 'Media batch fixture',
          reason: 'e2e media batch fixture creation',
          initialVariant: {
            name: 'Standard',
            sku: `E2E-BATCH-${suffix}`,
            price: 150,
            quantity: 0,
          },
        }),
      },
      token,
    )
  ).body as { product: { id: string } };
  return created.product.id;
}

async function signIn(page: Page) {
  await page.goto('/sign-in');
  await page.getByLabel(/work email/i).fill(credentials!.merchantEmail);
  await page.getByLabel(/^password/i).fill(credentials!.password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).not.toHaveURL(/sign-in/, { timeout: 15_000 });
}

async function openMediaSection(page: Page, productId: string) {
  await page.goto(`/products/${productId}`);
  const dropzone = page.locator('[data-slot="upload-dropzone"]').first();
  await expect(dropzone).toBeVisible({ timeout: 15_000 });
  return dropzone;
}

async function confirmBatchDialog(page: Page, count: number, altPrefix: string) {
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  for (let index = 0; index < count; index += 1) {
    await dialog.locator(`#batch-alt-${index}`).fill(`${altPrefix} ${index}`);
  }
  await dialog.locator('#batch-reason-input').fill('e2e batch acceptance evidence');
  const noun = count === 1 ? 'file' : 'files';
  await dialog
    .getByRole('button', { name: new RegExp(`^add ${count} ${noun}$`, 'i') })
    .click();
}

test.describe('merchant product media batch acceptance', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );

  test('accepts a maximum-count batch of mixed image formats and enforces the cap', async ({
    page,
  }) => {
    const token = await merchantToken();
    const productId = await arrangeProduct(token, 'Max Batch');
    await signIn(page);
    const dropzone = await openMediaSection(page, productId);

    const stamp = Date.now();
    const files = [
      // 4 PNG, 3 JPEG, 3 WebP — every supported image format in one batch.
      ...Array.from({ length: 4 }, (_, i) => ({
        name: `e2e-max-${stamp}-p${i}.png`,
        mimeType: 'image/png',
        buffer: PNG,
      })),
      ...Array.from({ length: 3 }, (_, i) => ({
        name: `e2e-max-${stamp}-j${i}.jpg`,
        mimeType: 'image/jpeg',
        buffer: JPEG,
      })),
      ...Array.from({ length: 3 }, (_, i) => ({
        name: `e2e-max-${stamp}-w${i}.webp`,
        mimeType: 'image/webp',
        buffer: WEBP,
      })),
    ];
    await dropzone.locator('input[type="file"]').setInputFiles(files);

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await expect(dialog.getByRole('heading', { name: /add 10 media files/i })).toBeVisible();
    await confirmBatchDialog(page, 10, `max batch ${stamp}`);

    const queuePanel = page.getByLabel(/upload queue/i);
    await expect(queuePanel.getByText(/^added$/i)).toHaveCount(10, { timeout: 60_000 });
    await expect(queuePanel.getByText('10 of 10 added')).toBeVisible();

    // Every file is attached gallery evidence.
    await expect(page.getByText(`max batch ${stamp} 9`)).toBeVisible({ timeout: 15_000 });

    // The eleventh image is honestly pre-rejected against the per-product cap.
    await dropzone
      .locator('input[type="file"]')
      .setInputFiles([{ name: `e2e-max-${stamp}-extra.png`, mimeType: 'image/png', buffer: PNG }]);
    await expect(page.getByText(/10-image limit/i).first()).toBeVisible({ timeout: 10_000 });
  });

  test('keeps gallery order in selection order when completion order is scrambled', async ({
    page,
  }) => {
    const token = await merchantToken();
    const productId = await arrangeProduct(token, 'Ordering');
    await signIn(page);
    const dropzone = await openMediaSection(page, productId);

    // Delay the FIRST file's byte transfer so the later files complete
    // first. Transfers are identified by their padding marker bytes.
    await page.route('**/catalog/media-upload/**', async (route) => {
      const body = route.request().postDataBuffer();
      if (body?.includes(Buffer.from('MARK-FIRST'))) {
        await new Promise((resolve) => setTimeout(resolve, 4000));
      }
      await route.continue();
    });

    const stamp = Date.now();
    await dropzone.locator('input[type="file"]').setInputFiles([
      {
        name: `e2e-ord-${stamp}-a.png`,
        mimeType: 'image/png',
        buffer: padded(PNG, 'MARK-FIRST'),
      },
      {
        name: `e2e-ord-${stamp}-b.png`,
        mimeType: 'image/png',
        buffer: padded(PNG, 'MARK-SECOND'),
      },
      {
        name: `e2e-ord-${stamp}-c.png`,
        mimeType: 'image/png',
        buffer: padded(PNG, 'MARK-THIRD'),
      },
    ]);
    await confirmBatchDialog(page, 3, `order ${stamp}`);

    const queuePanel = page.getByLabel(/upload queue/i);
    await expect(queuePanel.getByText(/^added$/i)).toHaveCount(3, { timeout: 30_000 });

    // Gallery visual order must follow the user's selection order even
    // though the first file finished attaching last.
    await expect(page.getByText(`order ${stamp} 0`)).toBeVisible({ timeout: 15_000 });
    const galleryAlts = await page
      .getByLabel(/product media gallery/i)
      .locator('li')
      .allTextContents();
    const orderedIndexes = [0, 1, 2].map((position) =>
      galleryAlts.findIndex((text) => text.includes(`order ${stamp} ${position}`)),
    );
    expect(orderedIndexes[0]).toBeGreaterThanOrEqual(0);
    expect(orderedIndexes).toEqual([...orderedIndexes].sort((a, b) => a - b));
    await page.unroute('**/catalog/media-upload/**');
  });

  test('preserves successful files through partial failure and retries independently without duplicates', async ({
    page,
  }) => {
    const token = await merchantToken();
    const productId = await arrangeProduct(token, 'Partial');
    await signIn(page);
    const dropzone = await openMediaSection(page, productId);

    // One transfer is interrupted (aborted mid-flight); a second transfer
    // carries an invalid signature, exactly what an expired upload target
    // looks like to the server. The third transfers cleanly.
    await page.route('**/catalog/media-upload/**', async (route) => {
      const body = route.request().postDataBuffer();
      if (
        body?.includes(Buffer.from('MARK-INTERRUPTED')) ||
        body?.includes(Buffer.from('MARK-DISMISSED'))
      ) {
        await route.abort('connectionreset');
        return;
      }
      if (body?.includes(Buffer.from('MARK-EXPIRED'))) {
        const url = new URL(route.request().url());
        url.searchParams.set('token', 'tampered-expired-signature');
        await route.continue({ url: url.toString() });
        return;
      }
      await route.continue();
    });

    const stamp = Date.now();
    await dropzone.locator('input[type="file"]').setInputFiles([
      {
        name: `e2e-part-${stamp}-interrupted.png`,
        mimeType: 'image/png',
        buffer: padded(PNG, 'MARK-INTERRUPTED'),
      },
      {
        name: `e2e-part-${stamp}-expired.png`,
        mimeType: 'image/png',
        buffer: padded(PNG, 'MARK-EXPIRED'),
      },
      {
        name: `e2e-part-${stamp}-dismissed.png`,
        mimeType: 'image/png',
        buffer: padded(PNG, 'MARK-DISMISSED'),
      },
      {
        name: `e2e-part-${stamp}-clean.png`,
        mimeType: 'image/png',
        buffer: padded(PNG, 'MARK-CLEAN'),
      },
    ]);
    await confirmBatchDialog(page, 4, `partial ${stamp}`);

    const queuePanel = page.getByLabel(/upload queue/i);
    // Two honest failures, one success; the success is preserved.
    await expect(queuePanel.getByText(/^failed$/i)).toHaveCount(3, { timeout: 30_000 });
    await expect(queuePanel.getByText(/^added$/i)).toHaveCount(1, { timeout: 30_000 });
    await expect(queuePanel.getByText('1 of 4 added')).toBeVisible();
    await expect(page.getByText(`partial ${stamp} 3`)).toBeVisible({ timeout: 15_000 });

    // Independent retry: recover the interrupted file while the expired one
    // stays failed.
    await page.unroute('**/catalog/media-upload/**');
    await page.getByRole('button', { name: `Retry e2e-part-${stamp}-interrupted.png` }).click();
    await expect(queuePanel.getByText(/^added$/i)).toHaveCount(2, { timeout: 30_000 });
    await expect(queuePanel.getByText(/^failed$/i)).toHaveCount(2);
    await expect(page.getByText(`partial ${stamp} 0`)).toBeVisible({ timeout: 15_000 });

    // Recover the expired-signature file: the retry issues a fresh intent
    // with a valid signed target.
    await page.getByRole('button', { name: `Retry e2e-part-${stamp}-expired.png` }).click();
    await expect(queuePanel.getByText(/^added$/i)).toHaveCount(3, { timeout: 30_000 });
    await expect(queuePanel.getByText('3 of 4 added')).toBeVisible();

    // Removal: the remaining failure is dismissed out of the queue, which
    // never creates a gallery record for it.
    await page.getByRole('button', { name: `Dismiss e2e-part-${stamp}-dismissed.png` }).click();
    await expect(queuePanel.getByText(`e2e-part-${stamp}-dismissed.png`)).toHaveCount(0);
    await expect(queuePanel.getByText(/^failed$/i)).toHaveCount(0);
    expect(await page.getByText(`partial ${stamp} 2`).count()).toBe(0);

    // The same file can be re-selected afterwards as a fresh upload and
    // completes without duplicating any record.
    await dropzone.locator('input[type="file"]').setInputFiles([
      {
        name: `e2e-part-${stamp}-dismissed.png`,
        mimeType: 'image/png',
        buffer: padded(PNG, 'MARK-DISMISSED'),
      },
    ]);
    await confirmBatchDialog(page, 1, `partial ${stamp} 2`);
    await expect(page.getByText(`partial ${stamp} 2`)).toBeVisible({ timeout: 30_000 });

    // No duplicate records: exactly one gallery entry per file after
    // interruption, expiry, dismissal and recovery.
    for (const index of [0, 1, 2, 3]) {
      const entries = await page.getByText(`partial ${stamp} ${index}`).count();
      expect(entries).toBe(1);
    }
  });

  test('cancels queued and in-flight transfers honestly, then recovers without duplicates', async ({
    page,
  }) => {
    const token = await merchantToken();
    const productId = await arrangeProduct(token, 'Cancellation');
    await signIn(page);
    const dropzone = await openMediaSection(page, productId);

    // Hold every byte transfer open so the queue is observable mid-flight.
    await page.route('**/catalog/media-upload/**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 8000));
      await route.continue();
    });

    const stamp = Date.now();
    const fileEntries = [
      {
        name: `e2e-cancel-${stamp}-a.png`,
        mimeType: 'image/png',
        buffer: padded(PNG, 'MARK-CCA'),
      },
      {
        name: `e2e-cancel-${stamp}-b.png`,
        mimeType: 'image/png',
        buffer: padded(PNG, 'MARK-CCB'),
      },
      {
        name: `e2e-cancel-${stamp}-c.png`,
        mimeType: 'image/png',
        buffer: padded(PNG, 'MARK-CCC'),
      },
    ];
    await dropzone.locator('input[type="file"]').setInputFiles(fileEntries);
    await confirmBatchDialog(page, 3, `cancel ${stamp}`);

    // Progress evidence: the byte-transfer progress control renders while
    // transfers are in flight, and aggregate progress counts completions.
    await expect(
      page.getByRole('progressbar', { name: `Upload progress for e2e-cancel-${stamp}-a.png` }),
    ).toBeVisible({ timeout: 15_000 });
    const queuePanel = page.getByLabel(/upload queue/i);
    await expect(queuePanel.getByText('0 of 3 added')).toBeVisible();

    // With two lanes, the third file is still queued: cancellation stops it
    // before any transfer begins. Cancelled entries leave the panel
    // honestly instead of masquerading as uploads.
    await page.getByRole('button', { name: `Cancel e2e-cancel-${stamp}-c.png` }).click();
    await expect(queuePanel.getByText(`e2e-cancel-${stamp}-c.png`)).toHaveCount(0, {
      timeout: 10_000,
    });

    // Cancel the in-flight first transfer: the abort propagates through the
    // byte transfer and the item leaves the queue without attaching.
    await page.getByRole('button', { name: `Cancel e2e-cancel-${stamp}-a.png` }).click();
    await expect(queuePanel.getByText(`e2e-cancel-${stamp}-a.png`)).toHaveCount(0, {
      timeout: 10_000,
    });

    // Cancel the remaining in-flight transfer too, so no straggler attaches
    // after the batch is abandoned.
    await page.getByRole('button', { name: `Cancel e2e-cancel-${stamp}-b.png` }).click();
    await expect(queuePanel.getByText(`e2e-cancel-${stamp}-b.png`)).toHaveCount(0, {
      timeout: 10_000,
    });
    await page.unroute('**/catalog/media-upload/**');

    // No phantom media: nothing cancelled ever reaches the gallery.
    await expect(page.getByText(/no media yet/i)).toBeVisible();

    // Recovery: re-uploading the same files after cancellation yields
    // exactly one gallery record per file — no duplicate evidence.
    await dropzone.locator('input[type="file"]').setInputFiles(fileEntries);
    await confirmBatchDialog(page, 3, `cancel ${stamp}`);
    await expect(queuePanel.getByText(/^added$/i)).toHaveCount(3, { timeout: 30_000 });
    for (const index of [0, 1, 2]) {
      const entries = await page.getByText(`cancel ${stamp} ${index}`).count();
      expect(entries).toBe(1);
    }
  });
});
