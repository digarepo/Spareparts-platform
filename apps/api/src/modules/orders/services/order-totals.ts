import { createHash } from 'node:crypto';
import { Decimal } from 'decimal.js';
import {
  getCheckoutFinancialPolicy,
  type CheckoutFinancialPolicy,
} from '../../../policy/operational-policies';

export { getCheckoutFinancialPolicy };
export type {
  CheckoutFinancialPolicy,
  PriceTaxTreatment,
} from '../../../policy/operational-policies';

/**
 * Checkout financial calculation authority.
 *
 * @remarks
 * Product unit prices are the customer-visible merchandise prices. Their tax
 * treatment is an explicit deployment policy, never an inference from a
 * customer identifier. In inclusive mode the extracted tax component is
 * informational and is not added to the payable total again. Shipping is the
 * final configured charge for one seller order; no hidden weight or quantity
 * surcharge is applied. Production tax, shipping-tax, commission and
 * settlement treatment remain business-policy decisions outside this module.
 */
export interface QuoteLineInput {
  id: string;
  variantId: string;
  quantity: number;
  unitPrice: string;
}

export interface QuoteCartInput {
  id: string;
  tenantId: string;
  tenantName?: string;
  items: QuoteLineInput[];
}

export interface OrderTotalsResult {
  subtotalAmount: string;
  taxAmount: string;
  shippingAmount: string;
  totalAmount: string;
  totalItems: number;
  vatIncluded: boolean;
}

function decimalAmount(value: string): Decimal {
  const decimal = new Decimal(value);
  if (!decimal.isFinite()) throw new Error('Invalid monetary amount in checkout calculation');
  return decimal;
}

function money(value: Decimal): string {
  return value.toFixed(2);
}

/**
 * Computes authoritative order-level totals for one seller order.
 */
export function computeOrderTotals(
  items: Array<Pick<QuoteLineInput, 'unitPrice' | 'quantity'>>,
  policy: CheckoutFinancialPolicy = getCheckoutFinancialPolicy(),
): OrderTotalsResult {
  const vatRate = new Decimal(policy.vatRate);
  const subtotal = items.reduce(
    (sum, item) => sum.plus(decimalAmount(item.unitPrice).times(item.quantity)),
    new Decimal(0),
  );
  const totalItems = items.reduce((sum, item) => sum + item.quantity, 0);
  const vatIncluded = policy.priceTaxTreatment === 'inclusive';
  const tax = vatIncluded
    ? vatRate.equals(0)
      ? new Decimal(0)
      : subtotal.div(new Decimal(1).plus(vatRate)).times(vatRate)
    : subtotal.times(vatRate);

  const threshold = policy.shippingFreeSubtotalThreshold
    ? new Decimal(policy.shippingFreeSubtotalThreshold)
    : null;
  const shipping =
    threshold && subtotal.greaterThanOrEqualTo(threshold)
      ? new Decimal(0)
      : new Decimal(policy.shippingFlatAmount);
  const payable = subtotal.plus(shipping).plus(vatIncluded ? new Decimal(0) : tax);

  return {
    subtotalAmount: money(subtotal),
    taxAmount: money(tax),
    shippingAmount: money(shipping),
    totalAmount: money(payable),
    totalItems,
    vatIncluded,
  };
}

/**
 * Reads the tax-treatment snapshot stored with an immutable order.
 *
 * @remarks New orders carry explicit top-level treatment fields. Orders
 * written before that snapshot carry the legacy `vatContext.included` flag;
 * reading that stored fact is not retrospective recalculation. Unknown or
 * malformed history remains unknown rather than being reinterpreted.
 */
export function extractOrderFinancialTreatment(metadata: unknown): {
  vatIncluded?: boolean;
  priceTaxTreatment?: 'inclusive' | 'exclusive';
} {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {};
  const record = metadata as Record<string, unknown>;
  const legacyContext =
    record['vatContext'] && typeof record['vatContext'] === 'object'
      ? (record['vatContext'] as Record<string, unknown>)
      : undefined;
  const vatIncluded =
    typeof record['vatIncluded'] === 'boolean'
      ? record['vatIncluded']
      : typeof legacyContext?.['included'] === 'boolean'
        ? legacyContext['included']
        : undefined;
  const explicitTreatment = record['priceTaxTreatment'];
  const priceTaxTreatment =
    explicitTreatment === 'inclusive' || explicitTreatment === 'exclusive'
      ? explicitTreatment
      : vatIncluded === undefined
        ? undefined
        : vatIncluded
          ? 'inclusive'
          : 'exclusive';
  return {
    ...(vatIncluded !== undefined ? { vatIncluded } : {}),
    ...(priceTaxTreatment ? { priceTaxTreatment } : {}),
  };
}

function canonicalPolicy(policy: CheckoutFinancialPolicy) {
  return {
    currency: policy.currency,
    priceTaxTreatment: policy.priceTaxTreatment,
    shippingFlatAmount: money(new Decimal(policy.shippingFlatAmount)),
    shippingFreeSubtotalThreshold: policy.shippingFreeSubtotalThreshold
      ? money(new Decimal(policy.shippingFreeSubtotalThreshold))
      : null,
    vatRate: new Decimal(policy.vatRate).toString(),
  };
}

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export interface CartQuoteFingerprintInput {
  cartId: string;
  tenantId: string;
  items: QuoteLineInput[];
}

function canonicalCart(cart: CartQuoteFingerprintInput, policy: CheckoutFinancialPolicy) {
  return {
    cartId: cart.cartId,
    items: cart.items
      .map((item) => ({
        quantity: item.quantity,
        unitPrice: money(decimalAmount(item.unitPrice)),
        variantId: item.variantId,
      }))
      .sort((left, right) => left.variantId.localeCompare(right.variantId)),
    policy: canonicalPolicy(policy),
    tenantId: cart.tenantId,
    version: 1,
  };
}

/**
 * Creates an opaque confirmation fingerprint for the financial cart state.
 *
 * @remarks
 * This is an optimistic-agreement digest, not a bearer credential. The server
 * always recomputes it from authoritative cart rows before conversion.
 */
export function cartQuoteFingerprint(
  cart: CartQuoteFingerprintInput,
  policy: CheckoutFinancialPolicy = getCheckoutFinancialPolicy(),
): string {
  return digest(canonicalCart(cart, policy));
}

/**
 * Builds the customer-reviewable quote across all non-empty active carts.
 */
export function buildCheckoutQuote(
  carts: QuoteCartInput[],
  policy: CheckoutFinancialPolicy = getCheckoutFinancialPolicy(),
) {
  const quotableCarts = carts.filter((cart) => cart.items.length > 0);
  const cartQuotes = quotableCarts.map((cart) => {
    const totals = computeOrderTotals(cart.items, policy);
    return {
      cartId: cart.id,
      tenantId: cart.tenantId,
      tenantName: cart.tenantName ?? cart.tenantId,
      lineCount: cart.items.length,
      totalUnits: totals.totalItems,
      currency: policy.currency,
      merchandiseSubtotalAmount: totals.subtotalAmount,
      taxAmount: totals.taxAmount,
      shippingAmount: totals.shippingAmount,
      totalAmount: totals.totalAmount,
      vatIncluded: totals.vatIncluded,
      quoteFingerprint: cartQuoteFingerprint(
        { cartId: cart.id, tenantId: cart.tenantId, items: cart.items },
        policy,
      ),
    };
  });

  const sum = (selector: (cart: (typeof cartQuotes)[number]) => string) =>
    money(cartQuotes.reduce((total, cart) => total.plus(selector(cart)), new Decimal(0)));

  const cartFingerprints = cartQuotes
    .map((cart) => ({ cartId: cart.cartId, quoteFingerprint: cart.quoteFingerprint }))
    .sort((left, right) => left.cartId.localeCompare(right.cartId));

  return {
    quoteFingerprint: digest({
      carts: cartFingerprints,
      policy: canonicalPolicy(policy),
      version: 1,
    }),
    generatedAt: new Date().toISOString(),
    currency: policy.currency,
    priceTaxTreatment: policy.priceTaxTreatment,
    vatRate: policy.vatRate,
    carts: cartQuotes,
    totals: {
      lineCount: cartQuotes.reduce((total, cart) => total + cart.lineCount, 0),
      totalUnits: cartQuotes.reduce((total, cart) => total + cart.totalUnits, 0),
      currency: policy.currency,
      merchandiseSubtotalAmount: sum((cart) => cart.merchandiseSubtotalAmount),
      taxAmount: sum((cart) => cart.taxAmount),
      shippingAmount: sum((cart) => cart.shippingAmount),
      totalAmount: sum((cart) => cart.totalAmount),
    },
  };
}
