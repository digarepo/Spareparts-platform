import { Decimal } from 'decimal.js';

export const CART_LIFETIME_DAYS = 30;
export const CART_MAX_LINE_QUANTITY = 999;
export const CART_MAX_LINES = 100;
export const DEFAULT_RESERVATION_HOLD_MS = 60 * 60 * 1000;
/**
 * How long an unconfirmed (pending) order may hold its stock backing before
 * the expiry sweep cancels it and releases the reservation. Merchant
 * confirmation is a next-business-day operation in this marketplace, so the
 * window is deliberately longer than the warehouse hold above. Once an order
 * is confirmed the merchant has committed to fulfil it and the reservation
 * no longer expires.
 */
export const ORDER_RESERVATION_HOLD_MS = 24 * 60 * 60 * 1000;
export const RECONCILIATION_MAX_BATCH_SIZE = 100;

export type PriceTaxTreatment = 'inclusive' | 'exclusive';

export interface CheckoutFinancialPolicy {
  priceTaxTreatment: PriceTaxTreatment;
  vatRate: string;
  shippingFlatAmount: string;
  shippingFreeSubtotalThreshold?: string;
  currency: 'ETB';
}

const FINANCIAL_DECIMAL_PATTERN = /^\d+(\.\d+)?$/;

function configuredFinancialDecimal(
  env: Record<string, string | undefined>,
  name: string,
  fallback: string | undefined,
): string {
  const value = env[name] ?? fallback;
  if (value === undefined) {
    throw new Error(`${name} is required when NODE_ENV=production`);
  }
  if (!FINANCIAL_DECIMAL_PATTERN.test(value)) {
    throw new Error(`${name} must be a non-negative decimal string`);
  }
  const decimal = new Decimal(value);
  if (!decimal.isFinite() || decimal.isNegative()) {
    throw new Error(`${name} must be a non-negative decimal string`);
  }
  return value;
}

/**
 * Reads the explicit checkout financial policy from deployment configuration.
 *
 * @remarks
 * The defaults reproduce the staging acceptance fixture and are visible in
 * the operational policy catalog. They are not a final production tax or
 * shipping policy; each deployment must consciously review and record them.
 */
export function getCheckoutFinancialPolicy(
  env: Record<string, string | undefined> = process.env,
): CheckoutFinancialPolicy {
  const production = env.NODE_ENV === 'production';
  const fallback = <T>(value: T): T | undefined => (production ? undefined : value);
  const rawTreatment = env.CHECKOUT_PRICE_TAX_TREATMENT ?? fallback('inclusive');
  if (rawTreatment === undefined) {
    throw new Error('CHECKOUT_PRICE_TAX_TREATMENT is required when NODE_ENV=production');
  }
  if (rawTreatment !== 'inclusive' && rawTreatment !== 'exclusive') {
    throw new Error('CHECKOUT_PRICE_TAX_TREATMENT must be inclusive or exclusive');
  }

  const vatRate = configuredFinancialDecimal(env, 'CHECKOUT_VAT_RATE', fallback('0.15'));
  if (new Decimal(vatRate).greaterThan(1)) {
    throw new Error('CHECKOUT_VAT_RATE must be a decimal rate not greater than 1');
  }

  const rawThreshold = env.CHECKOUT_SHIPPING_FREE_THRESHOLD ?? fallback('2000.00');
  if (production && rawThreshold === undefined) {
    throw new Error('CHECKOUT_SHIPPING_FREE_THRESHOLD is required when NODE_ENV=production');
  }
  const shippingFreeSubtotalThreshold =
    rawThreshold === undefined
      ? undefined
      : rawThreshold.toLowerCase() === 'disabled'
        ? undefined
        : configuredFinancialDecimal(env, 'CHECKOUT_SHIPPING_FREE_THRESHOLD', fallback('2000.00'));

  return {
    priceTaxTreatment: rawTreatment,
    vatRate,
    shippingFlatAmount: configuredFinancialDecimal(
      env,
      'CHECKOUT_SHIPPING_FLAT_AMOUNT',
      fallback('50.00'),
    ),
    shippingFreeSubtotalThreshold,
    currency: 'ETB',
  };
}

function configuredNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? Math.min(24 * 60, value) : fallback;
}

export function getReconciliationDefaults() {
  return {
    olderThanMinutes: configuredNumber('PAYMENT_RECONCILIATION_MIN_AGE_MINUTES', 5),
    limit: Math.max(
      1,
      Math.min(
        RECONCILIATION_MAX_BATCH_SIZE,
        configuredNumber('PAYMENT_RECONCILIATION_BATCH_LIMIT', 25),
      ),
    ),
  };
}
