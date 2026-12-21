import { describe, expect, it } from 'vitest';
import {
  buildCheckoutQuote,
  cartQuoteFingerprint,
  computeOrderTotals,
  extractOrderFinancialTreatment,
  getCheckoutFinancialPolicy,
} from './order-totals';

const inclusivePolicy = getCheckoutFinancialPolicy({
  CHECKOUT_PRICE_TAX_TREATMENT: 'inclusive',
  CHECKOUT_VAT_RATE: '0.15',
  CHECKOUT_SHIPPING_FLAT_AMOUNT: '50.00',
  CHECKOUT_SHIPPING_FREE_THRESHOLD: '2000.00',
});

describe('checkout financial totals authority', () => {
  it('computes the staging VAT-inclusive reference fixture exactly', () => {
    const totals = computeOrderTotals([{ unitPrice: '1250.00', quantity: 1 }], inclusivePolicy);

    expect(totals).toEqual({
      subtotalAmount: '1250.00',
      taxAmount: '163.04',
      shippingAmount: '50.00',
      totalAmount: '1300.00',
      totalItems: 1,
      vatIncluded: true,
    });
  });

  it('takes VAT-inclusive tax out of the merchandise subtotal instead of charging it twice', () => {
    const totals = computeOrderTotals([{ unitPrice: '100.00', quantity: 2 }], inclusivePolicy);

    expect(totals.subtotalAmount).toBe('200.00');
    expect(totals.taxAmount).toBe('26.09');
    expect(totals.totalAmount).toBe('250.00');
  });

  it('adds VAT only for an explicitly exclusive treatment', () => {
    const exclusivePolicy = getCheckoutFinancialPolicy({
      CHECKOUT_PRICE_TAX_TREATMENT: 'exclusive',
      CHECKOUT_VAT_RATE: '0.15',
      CHECKOUT_SHIPPING_FLAT_AMOUNT: '50.00',
      CHECKOUT_SHIPPING_FREE_THRESHOLD: '2000.00',
    });

    const totals = computeOrderTotals([{ unitPrice: '1000.00', quantity: 1 }], exclusivePolicy);

    expect(totals).toMatchObject({
      subtotalAmount: '1000.00',
      taxAmount: '150.00',
      shippingAmount: '50.00',
      totalAmount: '1200.00',
      vatIncluded: false,
    });
  });

  it('uses only the explicitly configured shipping rule and no hidden quantity surcharge', () => {
    const totals = computeOrderTotals([{ unitPrice: '100.00', quantity: 6 }], inclusivePolicy);

    expect(totals.subtotalAmount).toBe('600.00');
    expect(totals.shippingAmount).toBe('50.00');
  });

  it('applies the configured free-shipping threshold per seller order', () => {
    const totals = computeOrderTotals([{ unitPrice: '2000.00', quantity: 1 }], inclusivePolicy);

    expect(totals.shippingAmount).toBe('0.00');
    expect(totals.totalAmount).toBe('2000.00');
  });

  it('reads explicit and legacy order tax-treatment snapshots without recalculating history', () => {
    expect(
      extractOrderFinancialTreatment({ vatIncluded: true, priceTaxTreatment: 'inclusive' }),
    ).toEqual({ vatIncluded: true, priceTaxTreatment: 'inclusive' });
    expect(extractOrderFinancialTreatment({ vatContext: { included: false } })).toEqual({
      vatIncluded: false,
      priceTaxTreatment: 'exclusive',
    });
    expect(extractOrderFinancialTreatment({ vatContext: { included: 'yes' } })).toEqual({});
    expect(extractOrderFinancialTreatment(null)).toEqual({});
  });

  it('honours an explicitly disabled free-shipping threshold', () => {
    const policy = getCheckoutFinancialPolicy({
      CHECKOUT_PRICE_TAX_TREATMENT: 'inclusive',
      CHECKOUT_VAT_RATE: '0.15',
      CHECKOUT_SHIPPING_FLAT_AMOUNT: '50.00',
      CHECKOUT_SHIPPING_FREE_THRESHOLD: 'disabled',
    });

    const totals = computeOrderTotals([{ unitPrice: '5000.00', quantity: 1 }], policy);
    expect(totals.shippingAmount).toBe('50.00');
    expect(totals.totalAmount).toBe('5050.00');
  });

  it('rounds extracted tax once at the order boundary using half-up cent precision', () => {
    const totals = computeOrderTotals([{ unitPrice: '0.05', quantity: 1 }], inclusivePolicy);

    expect(totals.subtotalAmount).toBe('0.05');
    expect(totals.taxAmount).toBe('0.01');
    expect(totals.totalAmount).toBe('50.05');
  });

  it('requires conscious financial configuration in production', () => {
    expect(() => getCheckoutFinancialPolicy({ NODE_ENV: 'production' })).toThrow(
      /CHECKOUT_PRICE_TAX_TREATMENT/,
    );
    expect(
      getCheckoutFinancialPolicy({
        NODE_ENV: 'production',
        CHECKOUT_PRICE_TAX_TREATMENT: 'inclusive',
        CHECKOUT_VAT_RATE: '0.15',
        CHECKOUT_SHIPPING_FLAT_AMOUNT: '50.00',
        CHECKOUT_SHIPPING_FREE_THRESHOLD: '2000.00',
      }).priceTaxTreatment,
    ).toBe('inclusive');
  });

  it('rejects invalid explicit financial configuration', () => {
    expect(() =>
      getCheckoutFinancialPolicy({
        CHECKOUT_PRICE_TAX_TREATMENT: 'sometimes',
        CHECKOUT_VAT_RATE: '0.15',
        CHECKOUT_SHIPPING_FLAT_AMOUNT: '50.00',
      }),
    ).toThrow(/CHECKOUT_PRICE_TAX_TREATMENT/);
    expect(() =>
      getCheckoutFinancialPolicy({
        CHECKOUT_PRICE_TAX_TREATMENT: 'inclusive',
        CHECKOUT_VAT_RATE: 'not-a-rate',
        CHECKOUT_SHIPPING_FLAT_AMOUNT: '50.00',
      }),
    ).toThrow(/CHECKOUT_VAT_RATE/);
  });

  it('produces stable cart fingerprints independent of input line order', () => {
    const first = cartQuoteFingerprint(
      {
        cartId: 'cart-1',
        tenantId: 'tenant-1',
        items: [
          { id: 'item-b', variantId: 'variant-b', quantity: 1, unitPrice: '20.00' },
          { id: 'item-a', variantId: 'variant-a', quantity: 2, unitPrice: '10.00' },
        ],
      },
      inclusivePolicy,
    );
    const second = cartQuoteFingerprint(
      {
        cartId: 'cart-1',
        tenantId: 'tenant-1',
        items: [
          { id: 'item-a', variantId: 'variant-a', quantity: 2, unitPrice: '10.00' },
          { id: 'item-b', variantId: 'variant-b', quantity: 1, unitPrice: '20.00' },
        ],
      },
      inclusivePolicy,
    );

    expect(first).toBe(second);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
  });

  it('changes the cart fingerprint when customer-visible financial inputs change', () => {
    const baseLine = { id: 'item-a', variantId: 'variant-a', quantity: 2, unitPrice: '10.00' };
    const base = {
      cartId: 'cart-1',
      tenantId: 'tenant-1',
      items: [baseLine],
    };
    const original = cartQuoteFingerprint(base, inclusivePolicy);

    expect(cartQuoteFingerprint({ ...base, cartId: 'cart-2' }, inclusivePolicy)).not.toBe(original);
    expect(
      cartQuoteFingerprint({ ...base, items: [{ ...baseLine, quantity: 3 }] }, inclusivePolicy),
    ).not.toBe(original);
    expect(
      cartQuoteFingerprint(
        { ...base, items: [{ ...baseLine, unitPrice: '11.00' }] },
        inclusivePolicy,
      ),
    ).not.toBe(original);
    expect(
      cartQuoteFingerprint(
        base,
        getCheckoutFinancialPolicy({
          CHECKOUT_PRICE_TAX_TREATMENT: 'inclusive',
          CHECKOUT_VAT_RATE: '0.15',
          CHECKOUT_SHIPPING_FLAT_AMOUNT: '60.00',
          CHECKOUT_SHIPPING_FREE_THRESHOLD: '2000.00',
        }),
      ),
    ).not.toBe(original);
  });

  it('builds per-seller and overall payable quotes including the informational tax component', () => {
    const quote = buildCheckoutQuote(
      [
        {
          id: 'cart-1',
          tenantId: 'tenant-1',
          tenantName: 'Seller One',
          items: [{ id: 'item-1', variantId: 'variant-1', quantity: 1, unitPrice: '1250.00' }],
        },
        {
          id: 'cart-2',
          tenantId: 'tenant-2',
          tenantName: 'Seller Two',
          items: [{ id: 'item-2', variantId: 'variant-2', quantity: 2, unitPrice: '100.00' }],
        },
      ],
      inclusivePolicy,
    );

    expect(quote.carts).toHaveLength(2);
    expect(quote.carts[0]).toMatchObject({
      cartId: 'cart-1',
      merchandiseSubtotalAmount: '1250.00',
      taxAmount: '163.04',
      shippingAmount: '50.00',
      totalAmount: '1300.00',
      vatIncluded: true,
    });
    expect(quote.totals).toMatchObject({
      merchandiseSubtotalAmount: '1450.00',
      taxAmount: '189.13',
      shippingAmount: '100.00',
      totalAmount: '1550.00',
      currency: 'ETB',
    });
    expect(quote.quoteFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(quote.carts.every((cart) => /^[a-f0-9]{64}$/.test(cart.quoteFingerprint))).toBe(true);
  });
});
