import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';

vi.mock('../../lib/cart', () => ({
  groupLinesByTenant: (lines: any[]) => [
    { tenantId: 'tenant-1', tenantName: 'Seller', lines, itemCount: 2, subtotal: 200 },
  ],
  useCart: () => ({
    lines: [
      {
        lineId: 'line-1',
        tenantId: 'tenant-1',
        tenantName: 'Seller',
        catalogVariantId: 'variant-1',
        productId: 'product-1',
        productName: 'Oil filter',
        variantName: 'Standard',
        quantity: 2,
        observedUnitPrice: 100,
        addedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    hydrated: true,
    itemCount: 2,
    subtotal: 200,
    updateQuantity: vi.fn(),
    removeLine: vi.fn(),
    applyReconciliation: vi.fn(),
  }),
  useServerCartSync: () => ({
    serverCart: null,
    validation: { checkoutReady: false, lines: [] },
    unsyncedOutcomes: [],
    staleDiffs: [
      {
        lineId: 'line-1',
        kind: 'price_changed',
        observedPrice: 100,
        currentPrice: 120,
        currentQuantity: 5,
      },
    ],
    syncError: null,
    checking: false,
    hasDiffs: true,
    serverReady: true,
  }),
  validationTruthMap: () => new Map(),
}));

import { CartPage } from './cart-page';

describe('STOREUI12-202 cart staleness smoke', () => {
  it('shows explicit drift and requires customer confirmation before checkout', () => {
    const html = renderToString(
      <MemoryRouter>
        <CartPage />
      </MemoryRouter>,
    );
    expect(html).toContain('changed since you added');
    expect(html).toContain('Update my cart');
    expect(html).toContain('Review the changes above before checking out');
    expect(html).not.toContain('Proceed to checkout</a>');
  });
});
