import { Decimal } from 'decimal.js';

/**
 * Shared order-totals computation — the single authority for the financial
 * decomposition the customer is charged.
 *
 * Ethiopia VAT model (15%):
 * - **VAT-inclusive pricing** (the platform posture for customer-facing
 *   catalog prices): `subtotal` is the VAT-inclusive merchandise amount the
 *   customer saw at checkout. `taxAmount` is the informational VAT component
 *   extracted from that inclusive subtotal (subtotal / 1.15 × 0.15); it is
 *   part of the subtotal, never added on top of it. The chargeable total is
 *   `subtotal + shipping`.
 * - **VAT-exclusive pricing**: `taxAmount = subtotal × 0.15` and the total is
 *   `subtotal + tax + shipping`.
 *
 * The flat delivery fee is a customer-facing final amount in either model.
 */
export const ETHIOPIA_VAT_RATE = 0.15;

export interface OrderTotalsInputItem {
  unitPrice: string | number;
  quantity: number;
}

export interface OrderTotals {
  subtotalAmount: string;
  taxAmount: string;
  shippingAmount: string;
  totalAmount: string;
  totalItems: number;
}

/**
 * Delivery fee schedule. Flat ETB 50.00 per order, waived at or above the
 * ETB 2,000 merchandise threshold, plus a weight surcharge placeholder when
 * more than five units ship in one order (1kg per unit assumed).
 */
export function computeOrderShipping(
  items: readonly OrderTotalsInputItem[],
  subtotal: Decimal,
): Decimal {
  const baseShippingRate = new Decimal('50.00');
  const freeShippingThreshold = new Decimal('2000.00');

  if (subtotal.greaterThanOrEqualTo(freeShippingThreshold)) {
    return new Decimal('0.00');
  }

  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
  const heavyItemSurcharge = totalQuantity > 5 ? new Decimal('25.00') : new Decimal('0.00');

  return baseShippingRate.plus(heavyItemSurcharge);
}

/** Computes the complete order financial decomposition with exact decimal arithmetic. */
export function computeOrderTotals(
  items: readonly OrderTotalsInputItem[],
  vatIncluded: boolean,
): OrderTotals {
  const subtotal = items.reduce((sum, item) => {
    const itemTotal = new Decimal(item.unitPrice).times(item.quantity);
    return sum.plus(itemTotal);
  }, new Decimal(0));

  let taxAmount: Decimal;
  let merchandiseAndTax: Decimal;
  if (vatIncluded) {
    // Inclusive: VAT is extracted from the subtotal for reporting; it is
    // already inside the customer-facing price and must not be charged twice.
    taxAmount = subtotal.div(1 + ETHIOPIA_VAT_RATE).times(ETHIOPIA_VAT_RATE);
    merchandiseAndTax = subtotal;
  } else {
    taxAmount = subtotal.times(ETHIOPIA_VAT_RATE);
    merchandiseAndTax = subtotal.plus(taxAmount);
  }

  const shippingAmount = computeOrderShipping(items, subtotal);
  const totalAmount = merchandiseAndTax.plus(shippingAmount);
  const totalItems = items.reduce((sum, item) => sum + item.quantity, 0);

  return {
    subtotalAmount: subtotal.toFixed(2),
    taxAmount: taxAmount.toFixed(2),
    shippingAmount: shippingAmount.toFixed(2),
    totalAmount: totalAmount.toFixed(2),
    totalItems,
  };
}

/**
 * Builds the server-computed checkout quote for the customer's active carts
 * from the authoritative carts view. Uses the same totals computation as
 * order conversion, so the displayed quote is exactly what checkout charges.
 */
export function buildCheckoutQuote(
  carts: ReadonlyArray<{
    id: string;
    tenantId: string;
    tenantName: string | null;
    items: ReadonlyArray<{ unitPrice: string; quantity: number }>;
  }>,
): {
  carts: Array<{
    cartId: string;
    tenantId: string;
    tenantName: string | null;
    itemCount: number;
    currency: 'ETB';
    subtotalAmount: string;
    taxAmount: string;
    shippingAmount: string;
    totalAmount: string;
  }>;
  totals: {
    itemCount: number;
    currency: 'ETB';
    subtotalAmount: string;
    shippingAmount: string;
    totalAmount: string;
  };
} {
  const quoted = carts
    .filter((cart) => cart.items.length > 0)
    .map((cart) => {
      const totals = computeOrderTotals(cart.items, true);
      return {
        cartId: cart.id,
        tenantId: cart.tenantId,
        tenantName: cart.tenantName,
        itemCount: totals.totalItems,
        currency: 'ETB' as const,
        subtotalAmount: totals.subtotalAmount,
        taxAmount: totals.taxAmount,
        shippingAmount: totals.shippingAmount,
        totalAmount: totals.totalAmount,
      };
    });

  const sum = (field: 'subtotalAmount' | 'shippingAmount' | 'totalAmount') =>
    quoted.reduce((acc, cart) => acc.plus(cart[field]), new Decimal(0)).toFixed(2);

  return {
    carts: quoted,
    totals: {
      itemCount: quoted.reduce((acc, cart) => acc + cart.itemCount, 0),
      currency: 'ETB',
      subtotalAmount: sum('subtotalAmount'),
      shippingAmount: sum('shippingAmount'),
      totalAmount: sum('totalAmount'),
    },
  };
}
