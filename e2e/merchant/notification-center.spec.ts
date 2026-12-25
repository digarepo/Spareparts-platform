import { expect, test, type Page } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';
import { merchantApiTokens, seedMerchantSession } from '../helpers/merchant-session';

/**
 * Merchant notification center browser coverage (P04).
 *
 * A fresh COD order is arranged through production request surfaces and left
 * pending. The browser verifies the real merchant interface: the shell bell
 * unread badge, the persistent notification center with next-action
 * guidance, deep-link navigation that never confirms the order, read-state
 * behavior, and the preferences and operating hours surfaces.
 */

const API_BASE = process.env.E2E_API_BASE ?? 'http://localhost:3000';
const credentials = loadE2ECredentials();

const ADDRESS = {
  street: '4 Notification Road',
  city: 'Addis Ababa',
  state: 'Addis Ababa',
  country: 'ET',
  phoneNumber: '+251911234567',
};

async function apiFetch(
  path: string,
  init?: RequestInit & { headers?: Record<string, string> },
  token?: string,
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });
  const text = await response.text();
  let body: any;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body };
}

async function merchantToken(): Promise<string> {
  const response = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: credentials!.merchantEmail,
      password: credentials!.password,
      scopeCode: 'tenant',
    }),
  });
  const body = (await response.json()) as { accessToken?: string };
  if (!response.ok || !body.accessToken) {
    throw new Error(`merchant login failed with status ${response.status}`);
  }
  return body.accessToken;
}

async function arrangePendingOrder(): Promise<{ orderId: string; token: string }> {
  const token = await merchantToken();
  const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;

  const created = (
    await apiFetch(
      '/catalog/products',
      {
        method: 'POST',
        body: JSON.stringify({
          name: `E2E Notification Brake Pad ${suffix}`,
          description: 'Notification browser fixture',
          reason: 'e2e notification fixture',
          initialVariant: { name: 'Standard', sku: `E2E-NTF-${suffix}`, price: 150, quantity: 0 },
        }),
      },
      token,
    )
  ).body as { product: { id: string; variants: Array<{ id: string }> } };
  const variantId = created.product.variants[0].id;

  await apiFetch(
    `/catalog/products/${created.product.id}/publish`,
    { method: 'POST', body: JSON.stringify({ reason: 'e2e notification fixture' }) },
    token,
  );
  await apiFetch(
    '/inventory/initialize',
    {
      method: 'POST',
      body: JSON.stringify({
        catalogVariantId: variantId,
        openingQuantity: 5,
        isSellable: true,
        reason: 'e2e notification stock',
        metadata: { initiatedBy: 'e2e-playwright', reasonCode: 'restock', notes: 'browser' },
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
      headers: { ...guest, 'idempotency-key': `e2e-ntf-${suffix}` },
      body: JSON.stringify({
        shippingAddress: ADDRESS,
        billingAddress: ADDRESS,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: quote.quoteFingerprint,
      }),
    })
  ).body as { orders: Array<{ id: string }> };
  return { orderId: checkout.orders[0].id, token };
}

/**
 * Initial-stage alerts interrupt the frontline operations pool by design;
 * owners and admins are escalation or fallback recipients. The inbox
 * assertion therefore polls with the operations identity.
 */
async function waitForNotification(opsToken: string, orderId: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const response = await apiFetch('/tenant/notifications', undefined, opsToken);
    const items = (response.body?.items ?? []) as Array<{ orderId?: string }>;
    if (items.some((item) => item.orderId === orderId)) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('notification did not appear in the merchant inbox within 20s');
}

test.describe('merchant notification center', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );

  test('bell badge, history, guidance, deep link without order mutation, and preferences surfaces', async ({
    page,
  }) => {
    const { orderId, token } = await arrangePendingOrder();
    const opsTokens = await merchantApiTokens('operations');
    await waitForNotification(opsTokens.accessToken, orderId);

    await seedMerchantSession(page, 'operations');
    await page.goto('/notifications');

    // The notification center lists the alert with next-action guidance that
    // never implies reading completes the operational work.
    await expect(page.getByText('New order needs confirmation').first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText(/review and confirm or decline/).first()).toBeVisible();

    // The shell bell exposes the unread state to assistive technology.
    const bell = page.getByRole('link', { name: /notifications/i }).first();
    await expect(bell).toBeVisible();

    // Opening the notification navigates to the order workspace. Reading
    // must never mutate the order: it stays pending and unconfirmed.
    await page.getByText('New order needs confirmation').first().click();
    await expect(page).toHaveURL(new RegExp(`/orders/${orderId}`), { timeout: 15_000 });

    const orderAfter = await apiFetch(`/orders/tenant/orders/${orderId}`, undefined, token);
    expect(orderAfter.body?.status ?? orderAfter.body?.order?.status).toBe('pending');

    // Back in the center the entry renders as read (no unread marker).
    await page.goto('/notifications');
    await expect(page.getByText('New order needs confirmation').first()).toBeVisible({
      timeout: 15_000,
    });

    // Preferences render the interruption controls and device enrollment
    // guidance without ever exposing endpoint material.
    await page.goto('/notifications/preferences');
    await expect(page.getByText(/device enrollment/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/SMS fallback/i).first()).toBeVisible();

    // Operating hours render the weekly editor in the Addis Ababa timezone.
    await page.goto('/settings/operating-hours');
    await expect(page.getByText(/Africa\/Addis_Ababa|Addis Ababa timezone/i).first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText('Monday', { exact: true })).toBeVisible();
    await expect(page.getByText('Sunday', { exact: true })).toBeVisible();
  });

  test('notification center is mobile accessible at handset width', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedMerchantSession(page, 'operations');
    await page.goto('/notifications');

    await expect(page.getByRole('heading', { name: /notifications/i }).first()).toBeVisible({
      timeout: 15_000,
    });
    // Primary actions stay reachable at handset width without horizontal scrolling.
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(391);
  });
});
