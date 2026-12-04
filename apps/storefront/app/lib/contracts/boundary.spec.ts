import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { ContractValidationError } from '../api/errors';
import { CartValidationReportSchema } from './cart.views';
import { parseOrThrow } from './parse';

describe('storefront contract validation boundary', () => {
  it('accepts a complete non-mutating cart validation report', () => {
    expect(
      CartValidationReportSchema.safeParse({
        checkoutReady: false,
        hasLines: true,
        lines: [
          {
            cartId: 'cart-1',
            cartItemId: 'line-1',
            variantId: 'variant-1',
            tenantId: 'tenant-1',
            productName: 'Brake pads',
            variantName: 'Front set',
            quantity: 2,
            observedUnitPrice: '100.00',
            currentPrice: '110.00',
            currentStock: 4,
            status: 'price_changed',
            issues: ['price_changed'],
          },
        ],
      }).success,
    ).toBe(true);
  });

  it('rejects malformed critical data instead of allowing fabricated rendering', () => {
    expect(
      CartValidationReportSchema.safeParse({
        checkoutReady: true,
        hasLines: true,
        lines: [
          {
            cartId: '',
            cartItemId: 'line-1',
            variantId: 'variant-1',
            tenantId: 'tenant-1',
            productName: 'Brake pads',
            variantName: 'Front set',
            quantity: 0,
            observedUnitPrice: '100.00',
            currentPrice: null,
            status: 'unknown',
            issues: [],
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('throws an explicit validation error with boundary context', () => {
    expect(() => parseOrThrow(z.object({ ok: z.boolean() }), {}, 'test boundary')).toThrow(
      ContractValidationError,
    );
  });
});
