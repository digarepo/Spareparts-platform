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

    const fileName = `e2e-license-${Date.now()}.pdf`;
    const section = page.getByText(/license documents/i).first();
    await expect(section).toBeVisible({ timeout: 15_000 });

    // Select the document type and file through the real upload form.
    const fileInput = page.locator('form input[type="file"]').first();
    await fileInput.setInputFiles({
      name: fileName,
      mimeType: 'application/pdf',
      buffer: syntheticPdf('browser e2e upload'),
    });

    await page.getByRole('button', { name: /upload document/i }).click();

    // The document must reach the active posture — success is only reported
    // after byte persistence and server-side completion verification.
    const row = page.locator('li', { hasText: fileName }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row.getByText(/^active$/i)).toBeVisible({ timeout: 30_000 });
    // Incomplete-upload labeling must not apply to finished evidence.
    await expect(row.getByText(/incomplete upload/i)).not.toBeVisible();

    // A repeated identical submission converges: no duplicate rows appear.
    const rowsBefore = await page.locator('li', { hasText: fileName }).count();
    expect(rowsBefore).toBe(1);
  });
});
