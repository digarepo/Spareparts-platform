import { describe, expect, it } from 'vitest';
import {
  CheckoutQuoteResponseSchema,
  CheckoutQuoteConfirmationSchema,
} from './checkout-quote.schema';

const fingerprint = 'a'.repeat(64);

describe('checkout quote contracts', () => {
  it('accepts a complete server-authoritative payable quote', () => {
    const parsed = CheckoutQuoteResponseSchema.parse({
      quoteFingerprint: fingerprint,
      generatedAt: '2026-12-21T00:00:00.000Z',
      currency: 'ETB',
      priceTaxTreatment: 'inclusive',
      vatRate: '0.15',
      carts: [
        {
          cartId: 'cart-1',
          tenantId: 'tenant-1',
          tenantName: 'Seller One',
          lineCount: 1,
          totalUnits: 1,
          currency: 'ETB',
          merchandiseSubtotalAmount: '1250.00',
          taxAmount: '163.04',
          shippingAmount: '50.00',
          totalAmount: '1300.00',
          vatIncluded: true,
          quoteFingerprint: fingerprint,
        },
      ],
      totals: {
        lineCount: 1,
        totalUnits: 1,
        currency: 'ETB',
        merchandiseSubtotalAmount: '1250.00',
        taxAmount: '163.04',
        shippingAmount: '50.00',
        totalAmount: '1300.00',
      },
    });

    expect(parsed.totals.totalAmount).toBe('1300.00');
  });

  it('requires a hex quote fingerprint for order confirmation', () => {
    expect(CheckoutQuoteConfirmationSchema.parse({ quoteFingerprint: fingerprint })).toEqual({
      quoteFingerprint: fingerprint,
    });
    expect(() =>
      CheckoutQuoteConfirmationSchema.parse({ quoteFingerprint: 'not-a-proof' }),
    ).toThrow();
  });

  it('rejects malformed decimal amounts', () => {
    expect(() =>
      CheckoutQuoteResponseSchema.parse({
        quoteFingerprint: fingerprint,
        generatedAt: '2026-12-21T00:00:00.000Z',
        currency: 'ETB',
        priceTaxTreatment: 'inclusive',
        vatRate: '0.15',
        carts: [],
        totals: {
          lineCount: 0,
          totalUnits: 0,
          currency: 'ETB',
          merchandiseSubtotalAmount: 'NaN',
          taxAmount: '0.00',
          shippingAmount: '0.00',
          totalAmount: '0.00',
        },
      }),
    ).toThrow();
  });
});
