import { describe, expect, it } from 'vitest';

import type { ServerCartView, ValidationLine } from '../contracts/cart.views';
import { OrderViewSchema } from '../contracts/checkout.views';
import type { CartLine } from './cart-model';
import {
  staleDiffsFromServerCart,
  staleDiffsFromValidation,
  validationTruthMap,
} from './server-cart';

function localLine(partial: Partial<CartLine> = {}): CartLine {
  return {
    lineId: 'line-1',
    tenantId: 'tenant-1',
    catalogVariantId: 'variant-1',
    productId: 'product-1',
    productName: 'Brake pads',
    variantName: 'Front',
    quantity: 2,
    observedUnitPrice: 100,
    addedAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  };
}

function validationLine(partial: Partial<ValidationLine> = {}): ValidationLine {
  return {
    cartId: 'cart-1',
    cartItemId: 'item-1',
    variantId: 'variant-1',
    tenantId: 'tenant-1',
    productName: 'Brake pads',
    variantName: 'Front',
    quantity: 2,
    observedUnitPrice: '100.00',
    currentPrice: '120.00',
    currentStock: 5,
    status: 'price_changed',
    issues: [],
    ...partial,
  };
}

describe('server cart reconciliation helpers', () => {
  it('builds reconciliation truth from validation prices and stock', () => {
    const truth = validationTruthMap([
      validationLine(),
      validationLine({ variantId: 'gone', status: 'unavailable', currentPrice: null }),
    ]);

    expect(truth.get('variant-1')).toEqual({ price: 120, quantity: 5 });
    expect(truth.has('gone')).toBe(false);
  });

  it('compares local observed prices with the server snapshot after sync', () => {
    const serverCart: ServerCartView = {
      customerId: 'guest:test',
      itemCount: 2,
      grandTotal: '240.00',
      carts: [
        {
          id: 'cart-1',
          tenantId: 'tenant-1',
          tenantName: 'Seller',
          status: 'active',
          expiresAt: null,
          subtotal: '240.00',
          items: [
            {
              id: 'item-1',
              variantId: 'variant-1',
              quantity: 2,
              unitPrice: '120.00',
              lineTotal: '240.00',
              productName: 'Brake pads',
              variantName: 'Front',
            },
          ],
        },
      ],
    };

    expect(staleDiffsFromServerCart(serverCart, [localLine()])).toEqual([
      {
        lineId: 'line-1',
        kind: 'price_changed',
        observedPrice: 100,
        currentPrice: 120,
      },
    ]);
  });

  it('maps server validation drift onto existing explicit diff kinds', () => {
    const diffs = staleDiffsFromValidation(
      [
        validationLine({ status: 'insufficient_stock', currentStock: 1 }),
        validationLine({ variantId: 'gone', status: 'unavailable', currentPrice: null }),
      ],
      [localLine(), localLine({ lineId: 'line-gone', catalogVariantId: 'gone' })],
    );

    expect(diffs).toEqual([
      {
        lineId: 'line-1',
        kind: 'quantity_reduced',
        observedPrice: 100,
        currentPrice: 120,
        currentQuantity: 1,
      },
      {
        lineId: 'line-gone',
        kind: 'unavailable',
        observedPrice: 100,
      },
    ]);
  });

  it('accepts the API order wire shape with nullable reservation and variant attributes', () => {
    const parsed = OrderViewSchema.safeParse({
      id: 'order-1',
      customerId: 'guest:test',
      statusId: 'pending',
      statusLabel: 'pending',
      totalItems: 1,
      lineCount: 1,
      items: [
        {
          id: 'item-1',
          orderId: 'order-1',
          tenantId: 'tenant-1',
          catalogVariantId: 'variant-1',
          inventoryReservationId: null,
          quantity: 1,
          unitPrice: '750.00',
          totalPrice: '750.00',
          productName: 'Oil filter',
          variantName: 'Standard',
          variantAttributes: null,
          pricingMetadata: { priceVerified: true },
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      totals: {
        subtotalAmount: '750.00',
        taxAmount: '97.83',
        shippingAmount: '50.00',
        totalAmount: '897.83',
      },
      addresses: {
        shipping: {
          street: 'Bole Road',
          city: 'Addis Ababa',
          state: 'Addis Ababa',
          country: 'ET',
          phoneNumber: '+251911234567',
        },
        billing: {
          street: 'Bole Road',
          city: 'Addis Ababa',
          state: 'Addis Ababa',
          country: 'ET',
          phoneNumber: '+251911234567',
        },
      },
      timestamps: {
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      metadata: { paymentMethod: 'cash_on_delivery' },
    });

    expect(parsed.success).toBe(true);
  });
});
