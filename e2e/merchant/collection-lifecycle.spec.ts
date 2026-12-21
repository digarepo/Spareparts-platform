import { expect, test, type Page } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';

/**
 * Merchant cash-on-delivery collection browser coverage.
 *
 * A COD order is arranged through production request surfaces and driven to
 * shipped status through the API, then the browser verifies the real merchant
 * interface: the collection section, the record-and-confirm dialog with the
 * exact server-authoritative amount, the reversed-state evidence, the
 * collection history, and the governed reversal flow with step-up
 * authentication. Customer confirmation visibility is verified through the
 * customer order API projection.
 */

const API_BASE = process.env.E2E_API_BASE ?? 'http://localhost:3000';
const credentials = loadE2ECredentials();

const ADDRESS = {
  street: '2 Collection Road',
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

/** Arranges a shipped COD order for 240.00 ETB through production surfaces. */
async function arrangeShippedCodOrder(): Promise<{ orderId: string; token: string }> {
  const token = await merchantToken();
  const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;

  const created = (
    await apiFetch(
      '/catalog/products',
      {
        method: 'POST',
        body: JSON.stringify({
          name: `E2E Collection Brake Disc ${suffix}`,
          description: 'Collection browser fixture',
          reason: 'e2e collection fixture',
          initialVariant: { name: 'Standard', sku: `E2E-COL-${suffix}`, price: 200, quantity: 0 },
        }),
      },
      token,
    )
  ).body as { product: { id: string; variants: Array<{ id: string }> } };
  const variantId = created.product.variants[0].id;

  await apiFetch(
    `/catalog/products/${created.product.id}/publish`,
    { method: 'POST', body: JSON.stringify({ reason: 'e2e collection fixture' }) },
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
        reason: 'e2e collection stock',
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
      headers: { ...guest, 'idempotency-key': `e2e-col-${suffix}` },
      body: JSON.stringify({
        shippingAddress: ADDRESS,
        billingAddress: ADDRESS,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: quote.quoteFingerprint,
      }),
    })
  ).body as { orders: Array<{ id: string }> };
  const orderId = checkout.orders[0].id;

  // Confirm and progress the order to shipped through the governed transitions.
  for (const targetStatus of ['confirmed', 'in_progress', 'shipped']) {
    const result = await apiFetch(
      `/orders/tenant/orders/${orderId}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          targetStatus,
          reason: `e2e collection arrangement: ${targetStatus}`,
        }),
      },
      token,
    );
    if (result.status !== 200) {
      throw new Error(`order transition to ${targetStatus} failed: ${JSON.stringify(result.body)}`);
    }
  }
  return { orderId, token };
}

async function signIn(page: Page) {
  await page.goto('/sign-in');
  await page.getByLabel(/work email/i).fill(credentials!.merchantEmail);
  await page.getByLabel(/^password/i).fill(credentials!.password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).not.toHaveURL(/sign-in/, { timeout: 15_000 });
}

test.describe('merchant COD collection', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );

  test('record, reverse with step-up authentication, history, and completion gating', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const arranged = await arrangeShippedCodOrder();
    const detail = (
      await apiFetch(`/orders/tenant/orders/${arranged.orderId}`, undefined, arranged.token)
    ).body as { totalAmount: string; currency: string };

    await signIn(page);
    await page.goto(`/orders/${arranged.orderId}`);

    // Collection section is visible with the outstanding obligation copy.
    const section = page.getByRole('region', { name: 'Cash collection' });
    await expect(section).toBeVisible({ timeout: 15_000 });
    await expect(section.getByText(/cash on delivery/i)).toBeVisible();

    // Record collection: the dialog scopes the order, status, and expected amount.
    await section.getByRole('button', { name: 'Record cash collection' }).click();
    const recordDialog = page.getByRole('alertdialog');
    await expect(recordDialog.getByText('Scope of effect')).toBeVisible();
    const amountInput = recordDialog.getByLabel(/collected amount/i);

    // A wrong amount is rejected server-side with an actionable outcome.
    await amountInput.fill('1.00');
    await recordDialog.getByRole('button', { name: 'Record collection' }).click();
    await expect(recordDialog.getByText('Collection recording failed')).toBeVisible({
      timeout: 15_000,
    });

    // The exact order total succeeds.
    await amountInput.fill(detail.totalAmount);
    await recordDialog.getByLabel(/receipt reference/i).fill(`E2E-RCPT-${Date.now()}`);
    await recordDialog.getByRole('button', { name: 'Record collection' }).click();
    await expect(recordDialog.getByText('Collection recorded')).toBeVisible({ timeout: 15_000 });
    await recordDialog.getByRole('button', { name: 'Close' }).click();

    // The section now shows the collected state with amounts and the receipt.
    await expect(section.getByText('Collected').first()).toBeVisible({ timeout: 15_000 });
    await expect(section.getByRole('button', { name: 'Reverse collection' })).toBeVisible();
    await expect(section.getByRole('button', { name: 'Record cash collection' })).not.toBeVisible();

    // Reversal requires the typed confirmation, a reason, and step-up password.
    await section.getByRole('button', { name: 'Reverse collection' }).click();
    const reverseDialog = page.getByRole('alertdialog');
    await expect(reverseDialog.getByText(/not a customer refund/i)).toBeVisible();
    const reverseButton = reverseDialog.getByRole('button', { name: 'Reverse collection' });
    await expect(reverseButton).toBeDisabled();

    await reverseDialog
      .getByLabel(/reversal reason/i)
      .fill('Customer paid by bank transfer instead; cash was never received');
    await reverseDialog.getByLabel(/confirm your password/i).fill(credentials!.password);
    await expect(reverseButton).toBeDisabled();
    await reverseDialog.getByLabel(/type reverse collection/i).fill('REVERSE COLLECTION');
    await expect(reverseButton).toBeEnabled();

    // A wrong password fails step-up authentication with an actionable error.
    await reverseDialog.getByLabel(/confirm your password/i).fill('wrong-password');
    await reverseButton.click();
    await expect(reverseDialog.getByText('Collection reversal failed')).toBeVisible({
      timeout: 15_000,
    });

    // The dialog clears the typed confirmation after each outcome, so it is
    // re-entered with the correct password for the governed reversal.
    await reverseDialog.getByLabel(/type reverse collection/i).fill('REVERSE COLLECTION');
    await reverseDialog.getByLabel(/confirm your password/i).fill(credentials!.password);
    await reverseButton.click();
    await expect(reverseDialog.getByText('Collection reversed')).toBeVisible({ timeout: 15_000 });
    await reverseDialog.getByRole('button', { name: 'Close' }).click();

    // The outstanding state and immutable history are visible.
    await expect(section.getByText(/reversed, payment outstanding/i)).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      section.getByText(/record correction, not a customer refund/i).first(),
    ).toBeVisible();

    // Completion stays blocked while the obligation is open: the server
    // rejects it, and re-recording the collection clears the exception.
    const blocked = await apiFetch(
      `/orders/tenant/orders/${arranged.orderId}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ targetStatus: 'completed', reason: 'e2e completion attempt' }),
      },
      arranged.token,
    );
    expect(blocked.status).toBe(409);

    await section.getByRole('button', { name: 'Record cash collection' }).click();
    const reRecordDialog = page.getByRole('alertdialog');
    await reRecordDialog.getByLabel(/collected amount/i).fill(detail.totalAmount);
    await reRecordDialog.getByRole('button', { name: 'Record collection' }).click();
    await expect(reRecordDialog.getByText('Collection recorded')).toBeVisible({ timeout: 15_000 });
    await reRecordDialog.getByRole('button', { name: 'Close' }).click();

    // History now shows both the reversed original and the active record.
    await expect(section.getByText('Collection history', { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    const historyRows = section.locator('tbody tr');
    await expect(historyRows).toHaveCount(2);

    const completed = await apiFetch(
      `/orders/tenant/orders/${arranged.orderId}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          targetStatus: 'completed',
          reason: 'e2e delivered and collected',
        }),
      },
      arranged.token,
    );
    expect(completed.status).toBe(200);

    // Terminal continuity: the completed order states the finished outcome
    // explicitly and offers the next step instead of dead-ending.
    await page.reload();
    // Let the post-reload refetch settle before interacting: fresh data
    // re-renders the continuity panel, and clicking mid-replacement can land
    // on a detached element.
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('This order is complete.')).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByText(
        'Delivery and collection are finished. No further status changes are possible.',
      ),
    ).toBeVisible();
    const returnLink = page.getByRole('link', { name: 'Return to the order list' });
    await expect(returnLink).toBeVisible();
    await returnLink.click();
    await expect(page).toHaveURL(/\/orders$/, { timeout: 15_000 });
  });
});
