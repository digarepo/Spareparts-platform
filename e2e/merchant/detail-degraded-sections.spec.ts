import { expect, test } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';
import { seedMerchantSession } from '../helpers/merchant-session';

/**
 * Merchant detail-route secondary-query degradation evidence.
 *
 * A failed secondary query on a detail page previously rendered as empty
 * data, presenting false operational copy ("No shipment recorded yet") as
 * verified truth. These specs force secondary query failures through route
 * interception and verify the section instead renders an explicit degraded
 * state with a retry control, while the rest of the page stays live.
 */

const API_BASE = process.env.E2E_API_BASE ?? 'http://localhost:3000';
const credentials = loadE2ECredentials();

const ADDRESS = {
  street: '9 Degradation Road',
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

/** Arranges a confirmed order with one fulfillment through production surfaces. */
async function arrangeFulfillment(): Promise<{ fulfillmentId: string; token: string }> {
  const token = await merchantToken();
  const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;

  const created = (
    await apiFetch(
      '/catalog/products',
      {
        method: 'POST',
        body: JSON.stringify({
          name: `E2E Degradation Hose ${suffix}`,
          description: 'Degradation evidence fixture',
          reason: 'e2e degradation fixture creation',
          initialVariant: { name: 'Standard', sku: `E2E-DEG-${suffix}`, price: 90, quantity: 0 },
        }),
      },
      token,
    )
  ).body as { product: { id: string; variants: Array<{ id: string }> } };
  const variantId = created.product.variants[0].id;

  await apiFetch(
    `/catalog/products/${created.product.id}/publish`,
    { method: 'POST', body: JSON.stringify({ reason: 'e2e degradation fixture' }) },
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
        reason: 'e2e degradation stock',
        metadata: { initiatedBy: 'e2e-playwright', reasonCode: 'restock', notes: 'degradation' },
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
      headers: { ...guest, 'idempotency-key': `e2e-deg-${suffix}` },
      body: JSON.stringify({
        shippingAddress: ADDRESS,
        billingAddress: ADDRESS,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: quote.quoteFingerprint,
      }),
    })
  ).body as { orders: Array<{ id: string }> };
  const orderId = checkout.orders[0].id;

  const confirm = await apiFetch(
    `/orders/tenant/orders/${orderId}/status`,
    { method: 'PATCH', body: JSON.stringify({ targetStatus: 'confirmed', reason: 'e2e confirm' }) },
    token,
  );
  if (confirm.status !== 200) throw new Error(`confirm failed: ${JSON.stringify(confirm.body)}`);

  const detail = (await apiFetch(`/orders/tenant/orders/${orderId}`, undefined, token)).body as {
    items: Array<{ id: string; quantity: number }>;
  };

  const fulfillment = (
    await apiFetch(
      '/fulfillments',
      {
        method: 'POST',
        body: JSON.stringify({
          orderId,
          method: 'carrier_delivery',
          reason: 'e2e degradation fulfillment',
          items: detail.items.map((item) => ({ orderItemId: item.id, quantity: item.quantity })),
        }),
      },
      token,
    )
  ).body as { id: string };

  return { fulfillmentId: fulfillment.id, token };
}

test.describe('merchant detail secondary-query degradation', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );

  test('shipment query failure degrades honestly and retries in place', async ({ page }) => {
    const arranged = await arrangeFulfillment();
    await seedMerchantSession(page);

    await page.route('**/shipments?*', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'forced failure for degradation evidence' }),
      }),
    );

    await page.goto(`/fulfillment/${arranged.fulfillmentId}`);

    // The primary detail still renders; the failed section degrades explicitly.
    await expect(page.getByText('Fulfillment summary')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Shipments are unavailable')).toBeVisible({ timeout: 15_000 });
    // False empty-state copy must never render for a failed query.
    await expect(page.getByText(/no shipment recorded yet/i)).toHaveCount(0);

    // Recovery: remove the failure and retry in place.
    await page.unroute('**/shipments?*');
    await page.getByRole('button', { name: /try again/i }).click();
    await expect(page.getByText(/no shipment recorded yet/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Shipments are unavailable')).toHaveCount(0);
  });
});
