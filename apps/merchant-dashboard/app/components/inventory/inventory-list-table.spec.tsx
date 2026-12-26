import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import type { MerchantInventoryItem } from '../../lib/inventory';
import { MerchantInventoryListTable } from './inventory-list-table';

const item: MerchantInventoryItem = {
  inventoryId: 'inventory-1',
  catalogVariantId: 'variant-1',
  productId: 'product-1',
  productName: 'Brake Pads',
  variantName: 'Standard',
  sku: 'BRK-001',
  quantities: { onHand: 12, reserved: 2, allocated: 1, available: 9 },
  status: { isActive: true, isSellable: true, lowStockThreshold: 3 },
  physicalVerification: {
    lastVerifiedAt: '2026-12-02T08:30:00.000Z',
    lastCountedQuantity: 10,
    lastDiscrepancy: -2,
    lastCommittedShortfall: 2,
  },
  updatedAt: '2026-12-02T09:00:00.000Z',
};

const response = {
  items: [item],
  pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
};

function renderTable(canMutateInventory: boolean) {
  return renderToStaticMarkup(
    <MerchantInventoryListTable
      canMutateInventory={canMutateInventory}
      data={response}
      dataUpdatedAt={Date.parse('2026-12-02T09:05:00.000Z')}
      error={null}
      hasActiveFilters={false}
      isError={false}
      isPending={false}
      onAdjust={vi.fn()}
      onOpenSaleHistory={vi.fn()}
      onRecordCount={vi.fn()}
      onRecordSale={vi.fn()}
      onSetSellability={vi.fn()}
      onPaginationChange={vi.fn()}
      onRetry={vi.fn()}
      pageIndex={0}
      pageSize={20}
    />,
  );
}

describe('MerchantInventoryListTable', () => {
  it('renders product, SKU, quantity breakdown, physical verification, status, and timestamp', () => {
    const html = renderTable(true);

    expect(html).toContain('Brake Pads');
    expect(html).toContain('Standard');
    expect(html).toContain('BRK-001');
    expect(html).toContain('On hand');
    expect(html).toContain('Reserved');
    expect(html).toContain('Available');
    expect(html).toContain('Physical count');
    expect(html).toContain('Counted 10');
    expect(html).toContain('Shortfall 2');
    expect(html).toContain('Tracked');
    expect(html).toContain('Showing 1-1 of 1');
  });

  it('shows adjustment actions only when the route permits them', () => {
    expect(renderTable(true)).toContain('Open inventory actions');
    expect(renderTable(false)).not.toContain('Open inventory actions');
  });
});
