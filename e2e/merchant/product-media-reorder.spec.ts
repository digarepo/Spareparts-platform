import { expect, test, type Page } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';

/**
 * Media ordering governance evidence: primary selection, reordering and
 * storefront propagation.
 *
 * Two images are attached through production request surfaces; the merchant
 * reorders them in the real Chromium interface; persistence is verified
 * after a full page reload; and the storefront detail gallery is verified
 * to present the reordered primary image first — the propagation chain the
 * buyer actually sees.
 */

const API_BASE = process.env.E2E_API_BASE ?? 'http://localhost:3000';
const STOREFRONT_BASE = process.env.E2E_STOREFRONT_BASE ?? 'http://localhost:3001';
const credentials = loadE2ECredentials();

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function apiFetch(
  path: string,
  init?: RequestInit,
  token?: string,
  base: string = API_BASE,
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${base}${path}`, {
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

/** Attaches one image through the real intent/transfer/complete/attach chain. */
async function attachImage(token: string, productId: string, altText: string, marker: string) {
  const bytes = Buffer.concat([PNG, Buffer.from(marker)]);
  const intent = (
    await apiFetch(
      '/catalog/media/upload-intents',
      {
        method: 'POST',
        body: JSON.stringify({ kind: 'image', contentType: 'image/png', byteSize: bytes.length }),
      },
      token,
    )
  ).body as {
    assetId: string;
    uploadUrl: string;
    uploadMethod: string;
    uploadHeaders: Record<string, string>;
  };

  const upload = await fetch(intent.uploadUrl, {
    method: intent.uploadMethod,
    headers: intent.uploadHeaders,
    body: new Uint8Array(bytes),
  });
  expect(upload.status).toBeLessThan(300);

  await apiFetch(
    `/catalog/media/${intent.assetId}/complete`,
    { method: 'POST', body: JSON.stringify({ altText }) },
    token,
  );
  const attached = await apiFetch(
    `/catalog/products/${productId}/media`,
    {
      method: 'POST',
      body: JSON.stringify({
        mediaAssetId: intent.assetId,
        altText,
        reason: 'e2e reorder fixture attach',
      }),
    },
    token,
  );
  expect(attached.status).toBeLessThan(300);
}

test.describe('merchant media ordering governance', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );

  test('reorder changes the primary image, persists after reload, and propagates to the storefront', async ({
    page,
  }) => {
    const token = await merchantToken();
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const created = (
      await apiFetch(
        '/catalog/products',
        {
          method: 'POST',
          body: JSON.stringify({
            name: `E2E Reorder Rotor ${suffix}`,
            description: 'reorder fixture',
            reason: 'e2e reorder fixture creation',
            initialVariant: { name: 'Std', sku: `E2E-ORD-${suffix}`, price: 90, quantity: 0 },
          }),
        },
        token,
      )
    ).body as { product: { id: string; variants: Array<{ id: string }> } };
    const productId = created.product.id;

    const firstAlt = `ordering alpha ${suffix}`;
    const secondAlt = `ordering beta ${suffix}`;
    await attachImage(token, productId, firstAlt, 'AA');
    await attachImage(token, productId, secondAlt, 'BB');
    await apiFetch(
      `/catalog/products/${productId}/publish`,
      { method: 'POST', body: JSON.stringify({ reason: 'e2e reorder publish' }) },
      token,
    );

    // Sign in and confirm the initial ordering: alpha is primary.
    await page.goto('/sign-in');
    await page.getByLabel(/work email/i).fill(credentials!.merchantEmail);
    await page.getByLabel(/^password/i).fill(credentials!.password);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).not.toHaveURL(/sign-in/, { timeout: 15_000 });
    await page.goto(`/products/${productId}`);
    const gallery = page.getByLabel(/product media gallery/i);
    await expect(gallery).toBeVisible({ timeout: 15_000 });
    const initialOrder = await gallery.locator('li').allTextContents();
    expect(initialOrder[0]).toContain(firstAlt);
    expect(initialOrder[0]).toContain('Primary');

    // Reorder: beta moves earlier and becomes the primary visual. The move
    // control collects its governance reason through a browser prompt.
    page.once('dialog', async (dialog) => {
      await dialog.accept('e2e reorder: promote beta to primary');
    });
    await page.getByRole('button', { name: `Move ${secondAlt} earlier` }).click();
    await expect(gallery.locator('li').first()).toContainText(secondAlt, { timeout: 15_000 });
    await expect(gallery.locator('li').first()).toContainText('Primary');

    // Persistence: a full reload must show the same ordering — positions
    // are governed state, not client-side arrangement.
    await page.reload();
    await expect(gallery.locator('li').first()).toContainText(secondAlt, { timeout: 15_000 });
    await expect(gallery.locator('li').first()).toContainText('Primary');

    // Storefront propagation: the buyer-facing detail gallery leads with
    // the reordered primary image.
    await page.goto(`${STOREFRONT_BASE}/products/${productId}`);
    const storefrontGallery = page.getByLabel(/product images/i);
    await expect(storefrontGallery).toBeVisible({ timeout: 20_000 });
    const mainImage = page.locator('img[alt*="ordering"]').first();
    await expect(mainImage).toHaveAttribute('alt', secondAlt, { timeout: 15_000 });
  });
});
