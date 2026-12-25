import { expect, test, type Page } from '@playwright/test';
import { loadE2ECredentials } from '../helpers/e2e-env';
import { seedMerchantSession } from '../helpers/merchant-session';

/**
 * P02 browser evidence for the physical inventory workflow.
 *
 * The scenario uses the real merchant dashboard, API, database-backed inventory,
 * offline browser behavior, operation-id retry semantics, linked reversal, and
 * physical verification projection. It restores stock through the reversal it
 * performs; count evidence remains append-only by design.
 */

const credentials = loadE2ECredentials();
const API_BASE = process.env.E2E_API_BASE ?? 'http://localhost:3000';
const MERCHANT_BASE = process.env.E2E_MERCHANT_BASE ?? 'http://localhost:3002';

type InventoryRow = {
  inventoryId: string;
  catalogVariantId: string;
  sku: string;
  quantities: { onHand: number; reserved: number; allocated: number; available: number };
  status: { isSellable: boolean };
  updatedAt: string;
  physicalVerification?: {
    lastVerifiedAt: string | null;
    lastCountedQuantity: number | null;
    lastDiscrepancy: number | null;
  };
};

async function inventoryRows(token: string, search?: string): Promise<InventoryRow[]> {
  const params = new URLSearchParams({ page: '1', limit: '100' });
  if (search) params.set('search', search);
  const response = await fetch(`${API_BASE}/inventory?${params}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error(`inventory list failed with status ${response.status}`);
  const body = (await response.json()) as { items?: InventoryRow[] };
  return body.items ?? [];
}

async function inventoryRow(token: string, inventoryId: string): Promise<InventoryRow> {
  const rows = await inventoryRows(token);
  const row = rows.find((item) => item.inventoryId === inventoryId);
  if (!row) throw new Error(`inventory row ${inventoryId} not found`);
  return row;
}

async function persistedOperationId(page: Page, kind: string, targetId: string) {
  return page.evaluate(
    ([operationKind, operationTargetId]) => {
      const key = Object.keys(window.localStorage).find(
        (candidate) =>
          candidate.includes(`:physical-inventory-operation:${operationKind}:`) &&
          candidate.endsWith(`:${operationTargetId}`),
      );
      return key ? window.localStorage.getItem(key) : null;
    },
    [kind, targetId] as const,
  );
}

async function openFirstInventoryAction(page: Page, actionName: string) {
  const menuItem = page.getByRole('menuitem', { name: actionName });
  await expect(async () => {
    if (!(await menuItem.isVisible().catch(() => false))) {
      await page.locator('table').getByLabel('Open inventory actions').first().click();
    }
    await expect(menuItem).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await menuItem.click();
}

test.describe('merchant physical inventory', () => {
  test.skip(
    !credentials,
    'e2e credentials not provisioned; run tooling/provision-e2e-accounts.mjs',
  );

  test('records an offline-safe sale, reversal, and physical count through the inventory page', async ({
    page,
  }) => {
    const token = await seedMerchantSession(page);
    const candidates = await inventoryRows(token);
    const target = candidates.find(
      (row) => row.quantities.available >= 2 && row.quantities.onHand >= 2 && row.status.isSellable,
    );
    test.skip(
      !target,
      'no seeded inventory row has enough available stock for the browser scenario',
    );
    const targetRow = target!;
    const before = targetRow.quantities;

    await page.goto(`${MERCHANT_BASE}/inventory?q=${encodeURIComponent(targetRow.sku)}`);
    await expect(page).toHaveURL(/inventory/);
    await expect(page.locator('table').getByText(targetRow.sku)).toBeVisible({ timeout: 15_000 });

    await openFirstInventoryAction(page, 'Record in-store sale');
    const saleDialog = page.getByRole('alertdialog');
    await expect(saleDialog.getByText('Record in-store sale')).toBeVisible();
    await expect(saleDialog.getByText('Walk-in sale completed now')).toBeVisible();
    await expect(saleDialog.getByText('Operation identity', { exact: true })).toBeVisible();
    await expect(saleDialog.getByText('Available after sale')).toBeVisible();

    await saleDialog.getByLabel('Quantity').fill('1');
    await saleDialog.getByLabel('Counter reference').fill('E2E-COUNTER-P02');
    await expect(
      saleDialog.getByLabel('Sale stock preview').getByText(String(before.available - 1), {
        exact: true,
      }),
    ).toBeVisible();

    await page.context().setOffline(true);
    await saleDialog.getByRole('button', { name: 'Record sale', exact: true }).click();
    await expect(saleDialog.getByText('Sale not confirmed')).toBeVisible();
    await expect(saleDialog.getByText('No successful sale should be assumed')).toBeVisible();
    await expect(saleDialog.getByText('In-store sale recorded')).toHaveCount(0);

    await page.context().setOffline(false);
    const operationBeforeReload = await persistedOperationId(
      page,
      'physical-sale',
      targetRow.catalogVariantId,
    );
    expect(operationBeforeReload).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);

    await page.reload();
    await expect(page.locator('table').getByText(targetRow.sku)).toBeVisible({ timeout: 15_000 });
    await openFirstInventoryAction(page, 'Record in-store sale');
    const retrySaleDialog = page.getByRole('alertdialog');
    await retrySaleDialog.getByLabel('Quantity').fill('1');
    await retrySaleDialog.getByLabel('Counter reference').fill('E2E-COUNTER-P02');
    await expect
      .poll(() => persistedOperationId(page, 'physical-sale', targetRow.catalogVariantId))
      .toBe(operationBeforeReload);

    await retrySaleDialog.getByRole('button', { name: 'Record sale', exact: true }).click();
    await expect(
      retrySaleDialog.getByText(/In-store sale recorded|Sale already recorded/),
    ).toBeVisible({
      timeout: 15_000,
    });
    await expect
      .poll(() => persistedOperationId(page, 'physical-sale', targetRow.catalogVariantId))
      .toBeNull();

    await expect
      .poll(async () => (await inventoryRow(token, targetRow.inventoryId)).quantities, {
        timeout: 10_000,
      })
      .toEqual({
        onHand: before.onHand - 1,
        reserved: before.reserved,
        allocated: before.allocated,
        available: before.available - 1,
      });

    await retrySaleDialog.getByRole('button', { name: 'Reverse sale' }).first().click();
    const reversalDialog = page.getByRole('alertdialog');
    await expect(reversalDialog.getByText('Reverse in-store sale')).toBeVisible();
    await reversalDialog
      .getByLabel('Reversal reason')
      .fill('Browser verification sale was entered incorrectly');
    await reversalDialog.getByRole('button', { name: 'Reverse sale', exact: true }).click();
    await expect(reversalDialog.getByText(/Sale reversed|Reversal already recorded/)).toBeVisible({
      timeout: 15_000,
    });

    await expect
      .poll(async () => (await inventoryRow(token, targetRow.inventoryId)).quantities, {
        timeout: 10_000,
      })
      .toEqual(before);
    await reversalDialog.getByRole('button', { name: 'Close' }).click();

    const beforeCountRow = await inventoryRow(token, targetRow.inventoryId);
    await openFirstInventoryAction(page, 'Record stock count');
    const countDialog = page.getByRole('alertdialog');
    await expect(countDialog.getByText('Record stock count')).toBeVisible();
    const countedQuantity = beforeCountRow.quantities.onHand - 1;
    await countDialog.getByLabel('Counted quantity').fill(String(countedQuantity));
    await countDialog.getByLabel('Notes').fill('Browser verification count');
    await expect(countDialog.getByText('Recording the count does not change stock')).toBeVisible();
    await countDialog.getByRole('button', { name: 'Record count', exact: true }).click();
    await expect(
      countDialog.getByText(/Stock count recorded|Stock count already recorded/),
    ).toBeVisible({ timeout: 15_000 });

    await expect
      .poll(async () => {
        const row = await inventoryRow(token, targetRow.inventoryId);
        return {
          quantities: row.quantities,
          updatedAt: row.updatedAt,
          lastVerifiedAt: row.physicalVerification?.lastVerifiedAt ?? null,
          lastCountedQuantity: row.physicalVerification?.lastCountedQuantity ?? null,
          lastDiscrepancy: row.physicalVerification?.lastDiscrepancy ?? null,
        };
      })
      .toEqual({
        quantities: beforeCountRow.quantities,
        updatedAt: beforeCountRow.updatedAt,
        lastVerifiedAt: expect.any(String),
        lastCountedQuantity: countedQuantity,
        lastDiscrepancy: -1,
      });

    await expect(countDialog.getByText('Count uncertainty needs a decision')).toBeVisible();
    await countDialog.getByRole('button', { name: 'Mark listing not sellable' }).click();
    const notSellableDialog = page.getByRole('alertdialog');
    await expect(notSellableDialog.getByText('Change sellability')).toBeVisible();
    await expect(
      notSellableDialog.getByText('Physical count uncertainty requires investigation'),
    ).toBeVisible();
    await notSellableDialog.getByRole('button', { name: 'Make not sellable', exact: true }).click();
    await expect(notSellableDialog.getByText('Sellability updated')).toBeVisible({
      timeout: 15_000,
    });
    await expect
      .poll(async () => (await inventoryRow(token, targetRow.inventoryId)).status.isSellable, {
        timeout: 10_000,
      })
      .toBe(false);
    await notSellableDialog.getByRole('button', { name: 'Close' }).click();

    await expect(page.locator('table').getByText('Not sellable')).toBeVisible({ timeout: 15_000 });
    await openFirstInventoryAction(page, 'Make sellable');
    const restoreSellableDialog = page.getByRole('alertdialog');
    await restoreSellableDialog
      .getByLabel('Reason')
      .fill('Browser verification completed; restore normal selling');
    await restoreSellableDialog.getByRole('button', { name: 'Make sellable', exact: true }).click();
    await expect(restoreSellableDialog.getByText('Sellability updated')).toBeVisible({
      timeout: 15_000,
    });
    await expect
      .poll(async () => (await inventoryRow(token, targetRow.inventoryId)).status.isSellable, {
        timeout: 10_000,
      })
      .toBe(true);
    await restoreSellableDialog.getByRole('button', { name: 'Close' }).click();

    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.reload();
    expect(errors).toEqual([]);
  });
});
