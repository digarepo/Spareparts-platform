import { expect, test } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';
import { seedMerchantSession } from '../helpers/merchant-session';

/**
 * Permission-denied visibility evidence.
 *
 * Disabled mutation controls previously carried no explanation: a staff
 * member without the action permission saw inert buttons with no reason and
 * no escalation path. The action surfaces now state the restriction inline.
 * These specs render the real application with act permissions filtered out
 * of the authoritative validation response, which is exactly what a
 * restricted role receives from the server.
 */

const API_BASE = process.env.E2E_API_BASE ?? 'http://localhost:3000';
const credentials = loadE2ECredentials();

async function arrangeOrder(): Promise<string> {
  const login = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: credentials!.merchantEmail,
      password: credentials!.password,
      scopeCode: 'tenant',
    }),
  });
  const { accessToken: token } = (await login.json()) as { accessToken: string };
  const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` };

  const created = await (
    await fetch(`${API_BASE}/catalog/products`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: `E2E Permission Filter ${suffix}`,
        description: 'Permission visibility fixture',
        reason: 'e2e permission fixture creation',
        initialVariant: { name: 'Standard', sku: `E2E-PERM-${suffix}`, price: 80, quantity: 0 },
      }),
    })
  ).json();
  const variantId = created.product.variants[0].id;
  await fetch(`${API_BASE}/catalog/products/${created.product.id}/publish`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ reason: 'e2e permission fixture' }),
  });
  await fetch(`${API_BASE}/inventory/initialize`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      catalogVariantId: variantId,
      openingQuantity: 2,
      isSellable: true,
      reason: 'e2e permission stock',
      metadata: { initiatedBy: 'e2e-playwright', reasonCode: 'restock', notes: 'permission' },
    }),
  });

  const session = await (await fetch(`${API_BASE}/carts/session`, { method: 'POST' })).json();
  const guest = { 'content-type': 'application/json', 'x-cart-session': session.sessionToken };
  await fetch(`${API_BASE}/carts/lines`, {
    method: 'PUT',
    headers: guest,
    body: JSON.stringify({ lines: [{ variantId, quantity: 1 }] }),
  });
  const quote = await (await fetch(`${API_BASE}/checkout/quote`, { headers: guest })).json();
  const checkout = await (
    await fetch(`${API_BASE}/checkout`, {
      method: 'POST',
      headers: { ...guest, 'idempotency-key': `e2e-perm-${suffix}` },
      body: JSON.stringify({
        shippingAddress: {
          street: '7 Permission Lane',
          city: 'Addis Ababa',
          state: 'Addis Ababa',
          country: 'ET',
          phoneNumber: '+251911234567',
        },
        billingAddress: {
          street: '7 Permission Lane',
          city: 'Addis Ababa',
          state: 'Addis Ababa',
          country: 'ET',
          phoneNumber: '+251911234567',
        },
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: quote.quoteFingerprint,
      }),
    })
  ).json();
  return checkout.orders[0].id;
}

test.describe('permission-denied visibility', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );

  test('restricted role sees the denial reason beside disabled order actions', async ({ page }) => {
    const orderId = await arrangeOrder();
    await seedMerchantSession(page);

    // Filter act permissions out of the authoritative validation response,
    // exactly what the server returns for a restricted role.
    await page.route('**/auth/validate', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      if (body.user && Array.isArray(body.user.permissions)) {
        body.user.permissions = body.user.permissions.filter(
          (permission: string) => !permission.startsWith('act:'),
        );
      }
      await route.fulfill({ response, json: body });
    });

    await page.goto(`/orders/${orderId}`);
    await expect(page.getByText('Order summary')).toBeVisible({ timeout: 15_000 });

    // The restriction is stated inline with the honest escalation path.
    await expect(page.getByText(/your role cannot perform order actions/i)).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText(/contact your store administrator/i)).toBeVisible();

    // The controls are present but disabled, never silently missing.
    const confirmButton = page.getByRole('button', { name: 'Confirm order' });
    await expect(confirmButton).toBeVisible();
    await expect(confirmButton).toBeDisabled();
  });
});
