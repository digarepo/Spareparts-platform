import { describe, expect, it } from 'vitest';

import {
  cartTotals,
  diffCartAgainstTruth,
  groupLinesByTenant,
  reconcileLines,
  type CartLine,
} from './cart-model';

function line(partial: Partial<CartLine>): CartLine {
  return {
    lineId: 'l1',
    tenantId: 't1',
    catalogVariantId: 'v1',
    productId: 'p1',
    productName: 'Brake Pads',
    variantName: 'Front',
    quantity: 1,
    observedUnitPrice: 100,
    addedAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  };
}

describe('groupLinesByTenant', () => {
  it('groups lines by tenant with per-seller subtotals', () => {
    const groups = groupLinesByTenant([
      line({ lineId: 'a', tenantId: 't1', observedUnitPrice: 100, quantity: 2 }),
      line({ lineId: 'b', tenantId: 't2', observedUnitPrice: 50, quantity: 1 }),
      line({ lineId: 'c', tenantId: 't1', observedUnitPrice: 10, quantity: 3 }),
    ]);
    expect(groups).toHaveLength(2);
    const t1 = groups.find((g) => g.tenantId === 't1')!;
    expect(t1.subtotal).toBe(230);
    expect(t1.itemCount).toBe(5);
  });
});

describe('cartTotals', () => {
  it('sums items and observed subtotal across tenants', () => {
    const totals = cartTotals([
      line({ lineId: 'a', quantity: 2, observedUnitPrice: 100 }),
      line({ lineId: 'b', quantity: 1, observedUnitPrice: 50 }),
    ]);
    expect(totals).toEqual({ itemCount: 3, subtotal: 250 });
  });
});

describe('diffCartAgainstTruth', () => {
  it('returns no diffs when observed state matches truth', () => {
    const diffs = diffCartAgainstTruth(
      [line({})],
      new Map([['v1', { price: 100, quantity: 5 }]]),
    );
    expect(diffs).toEqual([]);
  });

  it('flags price_changed when current price differs from observed', () => {
    const diffs = diffCartAgainstTruth(
      [line({})],
      new Map([['v1', { price: 120, quantity: 5 }]]),
    );
    expect(diffs).toEqual([
      {
        lineId: 'l1',
        kind: 'price_changed',
        observedPrice: 100,
        currentPrice: 120,
        currentQuantity: 5,
      },
    ]);
  });

  it('flags unavailable when the variant is gone or unpriced', () => {
    const missing = diffCartAgainstTruth([line({})], new Map());
    const unpriced = diffCartAgainstTruth(
      [line({})],
      new Map([['v1', { quantity: 5 }]]),
    );
    expect(missing[0]!.kind).toBe('unavailable');
    expect(unpriced[0]!.kind).toBe('unavailable');
  });

  it('flags quantity_reduced when stock dropped below the line quantity', () => {
    const diffs = diffCartAgainstTruth(
      [line({ quantity: 5 })],
      new Map([['v1', { price: 100, quantity: 3 }]]),
    );
    expect(diffs[0]!.kind).toBe('quantity_reduced');
    expect(diffs[0]!.currentQuantity).toBe(3);
  });
});

describe('reconcileLines', () => {
  it('removes unavailable lines and clamps quantity to current stock', () => {
    const reconciled = reconcileLines(
      [
        line({ lineId: 'gone', catalogVariantId: 'v-gone', quantity: 2 }),
        line({ lineId: 'low', catalogVariantId: 'v-low', quantity: 5 }),
        line({ lineId: 'ok', catalogVariantId: 'v-ok', quantity: 2, observedUnitPrice: 100 }),
      ],
      new Map([
        ['v-low', { price: 110, quantity: 3 }],
        ['v-ok', { price: 105, quantity: 9 }],
      ]),
    );
    expect(reconciled.map((l) => l.lineId)).toEqual(['low', 'ok']);
    expect(reconciled[0]!.quantity).toBe(3);
    expect(reconciled[0]!.observedUnitPrice).toBe(110);
    expect(reconciled[1]!.observedUnitPrice).toBe(105);
  });

  it('drops lines whose reconciled quantity reaches zero', () => {
    const reconciled = reconcileLines(
      [line({ quantity: 2 })],
      new Map([['v1', { price: 100, quantity: 0 }]]),
    );
    expect(reconciled).toEqual([]);
  });
});
