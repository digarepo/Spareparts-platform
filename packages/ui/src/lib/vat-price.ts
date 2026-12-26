/**
 * VAT-aware merchant price entry arithmetic.
 *
 * The platform deployment fixes how stored catalog prices are interpreted
 * (inclusive or exclusive treatment) and the authoritative VAT rate.
 * Merchants may enter prices either as the customer-facing amount including
 * VAT or as the before-VAT amount; this is an input convenience only and
 * never changes tax liability, rate or treatment.
 *
 * All conversion uses full-precision decimal arithmetic internally. Rounding
 * to the currency's two decimal places happens only when a price is saved
 * or displayed, never inside the conversion chain, so repeated mode
 * switching cannot accumulate drift.
 */

import Decimal from 'decimal.js';

export type PriceEntryMode = 'includes-vat' | 'before-vat';
export type PriceTaxTreatment = 'inclusive' | 'exclusive';

export interface PriceDecomposition {
  /** Merchandise amount before VAT, rounded to two places for display. */
  beforeVatAmount: string;
  /** The VAT portion, rounded to two places for display. */
  vatAmount: string;
  /** The customer-facing price including VAT, rounded for display. */
  customerPrice: string;
}

function parseDecimal(value: string): Decimal | null {
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  try {
    return new Decimal(trimmed);
  } catch {
    return null;
  }
}

function parseRate(vatRate: string): Decimal | null {
  if (!/^\d+(\.\d+)?$/.test(vatRate.trim())) return null;
  try {
    return new Decimal(vatRate.trim());
  } catch {
    return null;
  }
}

function round2(value: Decimal): string {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

/** Lenient parser for conversion chaining: full-precision intermediate values are valid here. */
function parseChainDecimal(value: string): Decimal | null {
  const trimmed = value.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  try {
    return new Decimal(trimmed);
  } catch {
    return null;
  }
}

/**
 * Converts a displayed input between entry modes at full precision. The
 * result is the exact decimal string; callers decide when to round for
 * display or storage. Intermediate conversion results carry full precision
 * deliberately: rounding inside the chain is what causes drift after
 * repeated switches, so this parser is intentionally looser than the
 * storage boundary. Returns null when the input is not a valid amount.
 */
export function convertPriceEntryMode(
  amount: string,
  fromMode: PriceEntryMode,
  toMode: PriceEntryMode,
  vatRate: string,
): string | null {
  if (fromMode === toMode) return amount.trim() === '' ? null : amount.trim();
  const parsed = parseChainDecimal(amount);
  const rate = parseRate(vatRate);
  if (parsed === null || rate === null) return null;
  const multiplier = rate.plus(1);
  const converted =
    fromMode === 'before-vat' && toMode === 'includes-vat'
      ? parsed.times(multiplier)
      : parsed.div(multiplier);
  return converted.toString();
}

/**
 * Resolves the catalog price to store, in the deployment treatment's
 * representation, from a merchant entry in either mode. Rounding to two
 * places happens exactly here, at the storage boundary.
 */
export function resolveStoredPrice(
  amount: string,
  entryMode: PriceEntryMode,
  treatment: PriceTaxTreatment,
  vatRate: string,
): string | null {
  const parsed = parseDecimal(amount);
  const rate = parseRate(vatRate);
  if (parsed === null || rate === null) return null;
  const multiplier = rate.plus(1);
  const entryIsCustomerPrice = entryMode === 'includes-vat';
  const storedIsCustomerPrice = treatment === 'inclusive';
  if (entryIsCustomerPrice === storedIsCustomerPrice) {
    return round2(parsed);
  }
  const converted = entryIsCustomerPrice ? parsed.div(multiplier) : parsed.times(multiplier);
  return round2(converted);
}

/**
 * Decomposes a stored catalog price into before-VAT, VAT and customer price
 * rows for immediate display. Never applies tax twice: under inclusive
 * treatment the stored price already contains the VAT.
 */
export function decomposeStoredPrice(
  storedPrice: string,
  treatment: PriceTaxTreatment,
  vatRate: string,
): PriceDecomposition | null {
  const parsed = parseDecimal(storedPrice);
  const rate = parseRate(vatRate);
  if (parsed === null || rate === null) return null;
  const multiplier = rate.plus(1);
  if (treatment === 'inclusive') {
    const beforeVat = parsed.div(multiplier);
    return {
      beforeVatAmount: round2(beforeVat),
      vatAmount: round2(parsed.minus(beforeVat)),
      customerPrice: round2(parsed),
    };
  }
  const customerPrice = parsed.times(multiplier);
  return {
    beforeVatAmount: round2(parsed),
    vatAmount: round2(customerPrice.minus(parsed)),
    customerPrice: round2(customerPrice),
  };
}

/**
 * Decomposes a merchant's in-progress entry (in whichever mode) into the
 * same three rows, so the consequences are visible before saving.
 */
export function decomposeEntryPrice(
  amount: string,
  entryMode: PriceEntryMode,
  vatRate: string,
): PriceDecomposition | null {
  const parsed = parseDecimal(amount);
  const rate = parseRate(vatRate);
  if (parsed === null || rate === null) return null;
  const multiplier = rate.plus(1);
  if (entryMode === 'includes-vat') {
    const beforeVat = parsed.div(multiplier);
    return {
      beforeVatAmount: round2(beforeVat),
      vatAmount: round2(parsed.minus(beforeVat)),
      customerPrice: round2(parsed),
    };
  }
  const customerPrice = parsed.times(multiplier);
  return {
    beforeVatAmount: round2(parsed),
    vatAmount: round2(customerPrice.minus(parsed)),
    customerPrice: round2(customerPrice),
  };
}
