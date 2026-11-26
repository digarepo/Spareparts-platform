import { z } from 'zod';

/**
 * Money-safe primitives for payment contracts.
 *
 * @remarks
 * - **Authority:** amounts are integer minor units plus an ISO-4217 currency.
 * - **Invariants:** no floating-point money, no implicit currency conversion,
 *   no negative payment amount.
 * - Existing order snapshots store decimal strings in major units; conversion
 *   into minor units happens explicitly at the payment boundary.
 */

/** ISO-4217 alphabetic currency code in uppercase form. */
export const CurrencyCodeSchema = z
  .string()
  .regex(/^[A-Z]{3}$/, 'Currency must be an uppercase ISO-4217 code');
export type CurrencyCode = z.infer<typeof CurrencyCodeSchema>;

/**
 * Minor-unit exponent for currencies currently supported by the platform.
 *
 * @remarks Unknown currencies are rejected rather than guessed because an
 * incorrect exponent silently corrupts financial meaning.
 */
const CURRENCY_MINOR_UNITS: Readonly<Record<string, number>> = {
  ETB: 2,
  USD: 2,
  EUR: 2,
} as const;

/** Supported currency schema for payment initiation. */
export const PaymentCurrencySchema = CurrencyCodeSchema.refine(
  (currency) => currency in CURRENCY_MINOR_UNITS,
  'Unsupported payment currency',
);
export type PaymentCurrency = z.infer<typeof PaymentCurrencySchema>;

/** Money represented as integer minor units. */
export const MoneyMinorSchema = z.object({
  amountMinor: z.number().int().positive().safe(),
  currency: PaymentCurrencySchema,
});
export type MoneyMinor = z.infer<typeof MoneyMinorSchema>;

/** Non-negative minor-unit amount used for coverage/refund calculations. */
export const NonNegativeMoneyMinorSchema = z.object({
  amountMinor: z.number().int().nonnegative().safe(),
  currency: PaymentCurrencySchema,
});
export type NonNegativeMoneyMinor = z.infer<typeof NonNegativeMoneyMinorSchema>;

/**
 * Returns the number of decimal places in one major unit for a currency.
 *
 * @throws {Error} When the currency is not supported by the payment boundary.
 */
export function currencyMinorUnits(currency: string): number {
  const exponent = CURRENCY_MINOR_UNITS[currency];
  if (exponent === undefined) {
    throw new Error(`Unsupported payment currency: ${currency}`);
  }
  return exponent;
}

/**
 * Converts a non-negative decimal major-unit string to integer minor units.
 *
 * @remarks The conversion is string-based and exact. Inputs with more decimal
 * places than the currency supports are rejected instead of rounded, because
 * rounding would silently change a financial obligation.
 *
 * @throws {Error} When the decimal string or currency is invalid.
 */
export function decimalStringToMinorUnits(amount: string, currency: string): number {
  const exponent = currencyMinorUnits(currency);
  const match = /^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(amount);
  if (!match) {
    throw new Error(`Invalid non-negative decimal amount: ${amount}`);
  }

  const major = match[1];
  const fractional = match[2] ?? '';
  if (fractional.length > exponent) {
    throw new Error(`Amount ${amount} has more precision than ${currency} supports`);
  }

  const minorDigits = fractional.padEnd(exponent, '0');
  const minor = Number(`${major}${minorDigits}` || '0');
  if (!Number.isSafeInteger(minor)) {
    throw new Error(`Amount ${amount} exceeds safe integer minor-unit range`);
  }
  return minor;
}
