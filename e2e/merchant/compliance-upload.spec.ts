import { expect, test } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';

/**
 * Merchant compliance document upload browser e2e.
 *
 * Drives the real settings surface: selects a synthetic PDF, uploads it
 * through the signed transfer, and verifies the document leaves the
 * incomplete posture and becomes viewable evidence. Synthetic PDF bytes
 * only — never a real document. Requires
 * `node tooling/provision-e2e-accounts.mjs` plus running dev servers.
 */

const credentials = loadE2ECredentials();

// Minimal structurally valid PDF: correct magic signature, header and EOF.
function syntheticPdf(label: string): Buffer {
  return Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n% ${label}\n%%EOF\n`);
}

test.describe('merchant compliance document upload', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );

  test.beforeEach(async ({ page }) => {
    await page.goto('/sign-in');
    await page.getByLabel(/work email/i).fill(credentials!.merchantEmail);
    await page.getByLabel(/^password/i).fill(credentials!.password);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).not.toHaveURL(/sign-in/, { timeout: 15_000 });
  });

  test('uploads a synthetic license document to active evidence with honest states', async ({
    page,
  }) => {
    await page.goto('/settings');
    await expect(page).toHaveURL(/settings/);

    const stamp = Date.now();
    const fileName = `e2e-license-${stamp}.pdf`;
    const secondFileName = `e2e-license-${stamp}-b.pdf`;
    const section = page.getByText(/license documents/i).first();
    await expect(section).toBeVisible({ timeout: 15_000 });

    // The dropzone input accepts several files at once; selection stages
    // the batch for review with per-file classification before uploading.
    const fileInput = page.locator('[data-slot="upload-dropzone"] input[type="file"]').first();
    await fileInput.setInputFiles([
      {
        name: fileName,
        mimeType: 'application/pdf',
        buffer: syntheticPdf('browser e2e upload'),
      },
      {
        name: secondFileName,
        mimeType: 'application/pdf',
        buffer: syntheticPdf('browser e2e upload second'),
      },
    ]);

    // The review panel carries independent document types within one batch.
    const review = page.getByLabel(/documents ready to upload/i);
    await expect(review).toBeVisible({ timeout: 10_000 });
    await expect(review.getByText(fileName)).toBeVisible();
    await review
      .getByLabel(`Document type for ${secondFileName}`)
      .click();
    await page.getByRole('option', { name: /tin certificate/i }).click();
    await review.getByRole('button', { name: /upload 2 documents/i }).click();

    // Both documents must reach the active posture — success is only
    // reported after byte persistence and server-side completion verification.
    const documentList = page.getByRole('list', { name: /compliance documents/i });
    for (const name of [fileName, secondFileName]) {
      const row = documentList.locator('li', { hasText: name }).first();
      await expect(row).toBeVisible({ timeout: 30_000 });
      await expect(row.getByText(/^active$/i)).toBeVisible({ timeout: 30_000 });
      // Incomplete-upload labeling must not apply to finished evidence.
      await expect(row.getByText(/incomplete upload/i)).not.toBeVisible();
      const rows = await documentList.locator('li', { hasText: name }).count();
      expect(rows).toBe(1);
    }
    // Per-file classifications survive the batch: the first file keeps the
    // default business license type, the second was reclassified.
    const firstRow = documentList.locator('li', { hasText: fileName }).first();
    await expect(firstRow.getByText(/business license/i)).toBeVisible();
    const secondRow = documentList.locator('li', { hasText: secondFileName }).first();
    await expect(secondRow.getByText(/tin certificate/i)).toBeVisible();
    // The upload queue reported honest completion for both files.
    const queue = page.getByRole('list', { name: /document upload queue/i });
    await expect(queue.getByText(/^uploaded$/i)).toHaveCount(2);
  });
});
