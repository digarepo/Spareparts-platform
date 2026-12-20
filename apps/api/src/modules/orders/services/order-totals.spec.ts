import { describe, expect, it } from 'vitest';
import { buildCheckoutQuote, computeOrderTotals } from './order-totals';

describe('computeOrderTotals', () => {
  it('never charges VAT twice under inclusive pricing (acceptance decomposition)', () => {
    // DIGA acceptance case: unit price 1250 qty 1 previously totalled 1463.04
    // because the extracted VAT (163.04) was added on top of the inclusive price.
    const totals = computeOrderTotals([{ unitPrice: '1250.00', quantity: 1 }], true);
    expect(totals.subtotalAmount).toBe('1250.00');
    expect(totals.taxAmount).toBe('163.04'); // informational extraction: 1250/1.15*0.15
    expect(totals.shippingAmount).toBe('50.00');
    expect(totals.totalAmount).toBe('1300.00'); // subtotal + shipping, VAT already inside
    expect(totals.totalItems).toBe(1);
  });

  it('adds VAT on top only under exclusive pricing', () => {
    const totals = computeOrderTotals([{ unitPrice: '1250.00', quantity: 1 }], false);
    expect(totals.subtotalAmount).toBe('1250.00');
    expect(totals.taxAmount).toBe('187.50'); // 1250*0.15
    expect(totals.totalAmount).toBe('1487.50'); // 1250 + 187.50 + 50
  });

  it('waives delivery at the free-shipping threshold', () => {
    const totals = computeOrderTotals([{ unitPrice: '2000.00', quantity: 1 }], true);
    expect(totals.shippingAmount).toBe('0.00');
    expect(totals.totalAmount).toBe('2000.00');
  });

  it('applies the heavy-order surcharge above five units', () => {
    const totals = computeOrderTotals([{ unitPrice: '100.00', quantity: 6 }], true);
    expect(totals.shippingAmount).toBe('75.00');
  });

  it('sums quantities across lines for totalItems', () => {
    const totals = computeOrderTotals(
      [
        { unitPrice: '100.00', quantity: 2 },
        { unitPrice: '50.00', quantity: 3 },
      ],
      true,
    );
    expect(totals.totalItems).toBe(5);
    expect(totals.subtotalAmount).toBe('350.00');
  });

  it('keeps exact decimal arithmetic across fractional quantities of cents', () => {
    const totals = computeOrderTotals([{ unitPrice: '33.33', quantity: 3 }], true);
    expect(totals.subtotalAmount).toBe('99.99');
    expect(totals.totalAmount).toBe('149.99');
  });
});

describe('buildCheckoutQuote', () => {
  it('produces per-cart decomposition matching the conversion authority', () => {
    const quote = buildCheckoutQuote([
      {
        id: 'cart-1',
        tenantId: 'tenant-1',
        tenantName: 'Seller One',
        items: [{ unitPrice: '1250.00', quantity: 1 }],
      },
    ]);
    expect(quote.carts).toHaveLength(1);
    expect(quote.carts[0]?.totalAmount).toBe('1300.00');
    expect(quote.totals.totalAmount).toBe('1300.00');
    expect(quote.totals.shippingAmount).toBe('50.00');
  });

  it('aggregates multi-tenant delivery fees per order', () => {
    const quote = buildCheckoutQuote([
      {
        id: 'cart-1',
        tenantId: 'tenant-1',
        tenantName: 'Seller One',
        items: [{ unitPrice: '500.00', quantity: 1 }],
      },
      {
        id: 'cart-2',
        tenantId: 'tenant-2',
        tenantName: 'Seller Two',
        items: [{ unitPrice: '300.00', quantity: 1 }],
      },
    ]);
    // Two orders, two delivery fees — matching what bulk checkout creates.
    expect(quote.totals.shippingAmount).toBe('100.00');
    expect(quote.totals.totalAmount).toBe('900.00');
    expect(quote.totals.itemCount).toBe(2);
  });

  it('skips empty carts', () => {
    const quote = buildCheckoutQuote([
      { id: 'cart-1', tenantId: 'tenant-1', tenantName: null, items: [] },
    ]);
    expect(quote.carts).toHaveLength(0);
    expect(quote.totals.totalAmount).toBe('0.00');
  });
});
