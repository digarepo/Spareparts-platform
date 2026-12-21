import { expect, test, type Page } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';

/**
 * Merchant fulfillment creation and lifecycle browser coverage.
 *
 * API-driven arrangement uses only production request surfaces (catalog
 * creation, publish, explicit inventory initialization, guest cart, COD
 * checkout). The browser then drives every merchant fulfillment behavior:
 * explicit creation from a confirmed order, partial composition bounded by
 * remaining fulfillable quantities, preparation, shipment, dispatch,
 * tracking, delivery confirmation, and completion. No implicit fulfillment
 * creation exists anywhere in the flow.
 */

const API_BASE = process.env.E2E_API_BASE ?? 'http://localhost:3000';
const credentials = loadE2ECredentials();

const ADDRESS = {
  street: '1 Lifecycle Road',
  city: 'Addis Ababa',
  state: 'Addis Ababa',
  country: 'ET',
  phoneNumber: '+251911234567',
};

interface ArrangedOrder {
  orderId: string;
}

async function apiFetch(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      `arrangement ${init?.method ?? 'GET'} ${path} failed ${response.status}: ${JSON.stringify(body)}`,
    );
  }
  return body;
}

async function merchantToken(): Promise<string> {
  const body = (await apiFetch('/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      email: credentials!.merchantEmail,
      password: credentials!.password,
      scopeCode: 'tenant',
    }),
  })) as { accessToken: string };
  return body.accessToken;
}

/** Arranges a published, stocked product and a pending COD order for two units. */
async function arrangePendingOrder(): Promise<ArrangedOrder> {
  const token = await merchantToken();
  const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const auth = { authorization: `Bearer ${token}` };

  const created = (await apiFetch('/catalog/products', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      name: `E2E Fulfillment Pads ${suffix}`,
      description: 'Fulfillment lifecycle browser fixture',
      reason: 'e2e fulfillment lifecycle fixture',
      initialVariant: { name: 'Standard', sku: `E2E-FF-${suffix}`, price: 100, quantity: 0 },
    }),
  })) as { product: { id: string; variants: Array<{ id: string }> } };
  const variantId = created.product.variants[0].id;

  await apiFetch(`/catalog/products/${created.product.id}/publish`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ reason: 'e2e fulfillment lifecycle fixture' }),
  });

  await apiFetch('/inventory/initialize', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      catalogVariantId: variantId,
      openingQuantity: 10,
      isSellable: true,
      reason: 'e2e fulfillment lifecycle stock',
      metadata: { initiatedBy: 'e2e-playwright', reasonCode: 'restock', notes: 'browser fixture' },
    }),
  });

  const session = (await apiFetch('/carts/session', { method: 'POST' })) as {
    sessionToken: string;
  };
  const guest = { 'x-cart-session': session.sessionToken };
  await apiFetch('/carts/lines', {
    method: 'PUT',
    headers: guest,
    body: JSON.stringify({ lines: [{ variantId, quantity: 2 }] }),
  });
  const quote = (await apiFetch('/checkout/quote', { headers: guest })) as {
    quoteFingerprint: string;
  };
  const checkout = (await apiFetch('/checkout', {
    method: 'POST',
    headers: { ...guest, 'idempotency-key': `e2e-ff-${suffix}` },
    body: JSON.stringify({
      shippingAddress: ADDRESS,
      billingAddress: ADDRESS,
      paymentMethodId: 'cash_on_delivery',
      quoteFingerprint: quote.quoteFingerprint,
    }),
  })) as { orders: Array<{ id: string }> };
  return { orderId: checkout.orders[0].id };
}

/** Signs in through the real merchant form. */
async function signIn(page: Page) {
  await page.goto('/sign-in');
  await page.getByLabel(/work email/i).fill(credentials!.merchantEmail);
  await page.getByLabel(/^password/i).fill(credentials!.password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).not.toHaveURL(/sign-in/, { timeout: 15_000 });
}

/** Confirms one governance dialog action and closes it after the success outcome. */
async function confirmDialogAction(
  page: Page,
  actionName: string,
  options?: { reason?: string; fill?: Array<{ label: RegExp; value: string }> },
) {
  const dialog = page.getByRole('alertdialog');
  for (const field of options?.fill ?? []) {
    await dialog.getByLabel(field.label).fill(field.value);
  }
  if (options?.reason) {
    await dialog.getByLabel(/governance reason/i).fill(options.reason);
  }
  await dialog.getByRole('button', { name: actionName }).click();
  await expect(dialog.getByRole('status')).toBeVisible({ timeout: 15_000 });
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).not.toBeVisible();
}

test.describe('merchant fulfillment lifecycle', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned — run tooling/provision-e2e-accounts.mjs',
  );

  test('explicit creation, partial bounds, preparation, dispatch, tracking, delivery, completion', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const arranged = await arrangePendingOrder();
    await signIn(page);

    // Order detail opens directly; the order starts pending with nothing fulfilled.
    await page.goto(`/orders/${arranged.orderId}`);
    await expect(page.getByText('No fulfillments yet.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Confirm the order before creating a fulfillment.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Prepare fulfillment' }).first()).toBeDisabled();

    // Confirm the order through the governed dialog.
    await page.getByRole('button', { name: 'Confirm order' }).first().click();
    await confirmDialogAction(page, 'Confirm order', {
      reason: 'Stock verified, accepting the order for fulfillment',
    });
    await expect(page.getByText('Create the first fulfillment')).toBeVisible({
      timeout: 15_000,
    });

    // Open creation: quantities default to the full remaining composition.
    await page.getByRole('button', { name: 'Prepare fulfillment' }).first().click();
    const createDialog = page.getByRole('alertdialog');
    await expect(createDialog.getByText('Scope of effect')).toBeVisible();
    const quantityInput = createDialog.getByLabel(/quantity for/i).first();
    await expect(quantityInput).toHaveValue('2');

    // Over-commitment is rejected client-side before any server round trip.
    await quantityInput.fill('3');
    await expect(
      createDialog.getByText('Quantities must be whole numbers within the remaining'),
    ).toBeVisible();
    await expect(createDialog.getByRole('button', { name: 'Create fulfillment' })).toBeDisabled();

    // Partial fulfillment: commit one of two units.
    await quantityInput.fill('1');
    await createDialog.getByRole('button', { name: 'Create fulfillment' }).click();
    await expect(createDialog.getByRole('status')).toBeVisible({ timeout: 15_000 });
    await createDialog.getByRole('button', { name: 'Close' }).click();

    // The order projection shows the new fulfillment row; one unit remains
    // fulfillable, so preparation stays available.
    const fulfillmentRegion = page.getByRole('region', { name: 'Fulfillments' });
    await expect(fulfillmentRegion.getByRole('link', { name: 'Open fulfillment' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole('button', { name: 'Prepare fulfillment' }).first()).toBeEnabled();

    // Navigate to the fulfillment and drive preparation.
    await fulfillmentRegion.getByRole('link', { name: 'Open fulfillment' }).click();
    await expect(page).toHaveURL(/\/fulfillment\/[0-7][0-9A-HJKMNP-TV-Z]{25}/i, {
      timeout: 15_000,
    });
    await expect(page.getByText('Carrier Delivery').first()).toBeVisible();

    for (const target of ['Mark Processing', 'Mark Packed']) {
      await page.getByRole('button', { name: target, exact: true }).click();
      await confirmDialogAction(page, 'Confirm transition');
    }

    // Record the carrier shipment.
    await page.getByRole('button', { name: 'Record shipment' }).click();
    await confirmDialogAction(page, 'Record shipment', {
      fill: [{ label: /carrier name/i, value: 'e2e-test-carrier' }],
    });

    // Dispatch the fulfillment once the shipment exists.
    await page.getByRole('button', { name: 'Mark Dispatched', exact: true }).click();
    await confirmDialogAction(page, 'Confirm transition');

    // Progress the shipment through the carrier lifecycle.
    for (const target of ['Mark Handed To Carrier', 'Mark In Transit', 'Mark Out For Delivery']) {
      await page.getByRole('button', { name: target, exact: true }).click();
      await confirmDialogAction(page, 'Confirm transition');
    }

    // Append a tracking event.
    await page.getByRole('button', { name: 'Add tracking event' }).click();
    await confirmDialogAction(page, 'Add event', {
      fill: [{ label: /location/i, value: 'Addis Ababa' }],
    });
    await expect(page.getByText('Addis Ababa').first()).toBeVisible({ timeout: 15_000 });

    // Deliver, then record the immutable delivery confirmation.
    await page.getByRole('button', { name: 'Mark Delivered', exact: true }).click();
    await confirmDialogAction(page, 'Confirm transition');
    await page.getByRole('button', { name: 'Record delivery confirmation' }).click();
    await confirmDialogAction(page, 'Record confirmation', {
      fill: [{ label: /recipient name/i, value: 'E2E Recipient' }],
    });
    await expect(page.getByText('Delivery confirmed')).toBeVisible({ timeout: 15_000 });

    // Complete the fulfillment: the success outcome offers the order as the
    // next step instead of dead-ending inside the dialog.
    await page.getByRole('button', { name: 'Mark Completed', exact: true }).click();
    const completionDialog = page.getByRole('alertdialog');
    await completionDialog.getByRole('button', { name: 'Confirm transition' }).click();
    await expect(completionDialog.getByRole('link', { name: 'Open the order' })).toBeVisible({
      timeout: 15_000,
    });
    await completionDialog.getByRole('button', { name: 'Close' }).click();

    // Terminal continuity: the completed fulfillment states the finished
    // outcome explicitly and links back to its order.
    await expect(page.getByText('This fulfillment is complete.')).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole('link', { name: 'Open the order' })).toBeVisible();

    // Navigate back to the order: the linkage is explicit in both directions.
    await page.getByRole('link', { name: 'Open order' }).click();
    await expect(page).toHaveURL(new RegExp(`/orders/${arranged.orderId}`));
    const region = page.getByRole('region', { name: 'Fulfillments' });
    await expect(region.getByRole('link', { name: 'Open fulfillment' })).toBeVisible({
      timeout: 15_000,
    });
    // One unit remains fulfillable after the partial first fulfillment.
    await expect(page.getByRole('button', { name: 'Prepare fulfillment' }).first()).toBeEnabled();

    // The second fulfillment commits the remaining unit; afterwards preparation
    // is no longer offered because nothing fulfillable remains.
    await page.getByRole('button', { name: 'Prepare fulfillment' }).first().click();
    const secondDialog = page.getByRole('alertdialog');
    const secondQuantity = secondDialog.getByLabel(/quantity for/i).first();
    await expect(secondQuantity).toHaveValue('1');
    await secondDialog.getByRole('button', { name: 'Create fulfillment' }).click();
    await expect(secondDialog.getByRole('status')).toBeVisible({ timeout: 15_000 });
    await secondDialog.getByRole('button', { name: 'Close' }).click();
    await expect(
      page.getByText('All ordered units are committed to non-cancelled fulfillments'),
    ).toBeVisible({ timeout: 15_000 });
    // Only the always-rendered header action remains, and it is disabled.
    const prepareButtons = page.getByRole('button', { name: 'Prepare fulfillment' });
    await expect(prepareButtons).toHaveCount(1);
    await expect(prepareButtons.first()).toBeDisabled();
    await expect(region.getByRole('link', { name: 'Open fulfillment' })).toHaveCount(2);
  });
});
