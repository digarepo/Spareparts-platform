import { expect, test } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';
import { seedMerchantSession } from '../helpers/merchant-session';

/**
 * Merchant detail-route fetch failure recovery evidence.
 *
 * Detail routes previously rendered a bare alert with no recovery affordance
 * when the primary query failed, forcing operators to guess at a full page
 * reload. These specs force the detail query to fail through route
 * interception, verify the classified error state renders a retry control
 * with unverified content withheld, then prove that activating retry
 * re-fetches and renders the authoritative detail once the API recovers.
 */

const API_BASE = process.env.E2E_API_BASE ?? 'http://localhost:3000';
const credentials = loadE2ECredentials();

const ADDRESS = {
  street: '4 Retry Lane',
  city: 'Addis Ababa',
  state: 'Addis Ababa',
  country: 'ET',
  phoneNumber: '+251911234567',
};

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

/** Arranges one open COD order through production request surfaces. */
async function arrangeOrder(): Promise<string> {
  const token = await merchantToken();
  const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;

  const created = (
    await apiFetch(
      '/catalog/products',
      {
        method: 'POST',
        body: JSON.stringify({
          name: `E2E Retry Fixture Belt ${suffix}`,
          description: 'Retry evidence fixture',
          reason: 'e2e retry fixture creation',
          initialVariant: { name: 'Standard', sku: `E2E-RETRY-${suffix}`, price: 120, quantity: 0 },
        }),
      },
      token,
    )
  ).body as { product: { id: string; variants: Array<{ id: string }> } };
  const variantId = created.product.variants[0].id;

  await apiFetch(
    `/catalog/products/${created.product.id}/publish`,
    { method: 'POST', body: JSON.stringify({ reason: 'e2e retry fixture' }) },
    token,
  );
  await apiFetch(
    '/inventory/initialize',
    {
      method: 'POST',
      body: JSON.stringify({
        catalogVariantId: variantId,
        openingQuantity: 3,
        isSellable: true,
        reason: 'e2e retry stock',
        metadata: { initiatedBy: 'e2e-playwright', reasonCode: 'restock', notes: 'retry' },
      }),
    },
    token,
  );

  const session = (await apiFetch('/carts/session', { method: 'POST' })).body as {
    sessionToken: string;
  };
  const guest = { 'x-cart-session': session.sessionToken };
  await apiFetch('/carts/lines', {
    method: 'PUT',
    headers: guest,
    body: JSON.stringify({ lines: [{ variantId, quantity: 1 }] }),
  });
  const quote = (await apiFetch('/checkout/quote', { headers: guest })).body as {
    quoteFingerprint: string;
  };
  const checkout = (
    await apiFetch('/checkout', {
      method: 'POST',
      headers: { ...guest, 'idempotency-key': `e2e-retry-${suffix}` },
      body: JSON.stringify({
        shippingAddress: ADDRESS,
        billingAddress: ADDRESS,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: quote.quoteFingerprint,
      }),
    })
  ).body as { orders: Array<{ id: string }> };
  return checkout.orders[0].id;
}

test.describe('merchant detail fetch failure recovery', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );

  test('order detail failure renders retry control and recovers in place', async ({ page }) => {
    const orderId = await arrangeOrder();
    await seedMerchantSession(page);

    // Force the detail query to fail while leaving every other endpoint live.
    await page.route(`**/orders/tenant/orders/${orderId}`, (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'forced failure for retry evidence' }),
      }),
    );

    await page.goto(`/orders/${orderId}`);

    const retryButton = page.getByRole('button', { name: /try again/i });
    await expect(page.getByText('Order detail is unavailable')).toBeVisible({ timeout: 15_000 });
    await expect(retryButton).toBeVisible();
    // Unverified content is withheld: no order summary renders.
    await expect(page.getByText('Order summary')).toHaveCount(0);

    // The API recovers; retry must re-fetch in place without a page reload.
    await page.unroute(`**/orders/tenant/orders/${orderId}`);
    const detailResponse = page.waitForResponse(
      (response) =>
        response.url().includes(`/orders/tenant/orders/${orderId}`) && response.status() === 200,
    );
    await retryButton.click();
    await detailResponse;

    await expect(page.getByText('Order summary')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Order detail is unavailable')).toHaveCount(0);
  });
});
