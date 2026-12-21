import { z } from 'zod';
import { CurrencyAmountSchema } from './value-objects';

const QuoteFingerprintSchema = z
  .string()
  .regex(/^[a-f0-9]{64}$/, 'quoteFingerprint must be a lowercase SHA-256 hex digest');

const VatRateSchema = z.string().regex(/^\d+(\.\d+)?$/, 'VAT rate must be a decimal rate');

/**
 * Confirmation that the customer reviewed the current server-computed quote.
 */
export const CheckoutQuoteConfirmationSchema = z.object({
  quoteFingerprint: QuoteFingerprintSchema,
});
export type CheckoutQuoteConfirmation = z.infer<typeof CheckoutQuoteConfirmationSchema>;

const QuoteMoneySchema = CurrencyAmountSchema;

/**
 * Customer-reviewable financial quote for one seller cart.
 *
 * @remarks In inclusive mode `taxAmount` is the tax component already included
 * in the merchandise subtotal. It is informational there and is not added to
 * `totalAmount` again. In exclusive mode it is an additional payable component.
 */
export const CheckoutQuoteCartSchema = z.object({
  cartId: z.string().min(1),
  tenantId: z.string().min(1),
  tenantName: z.string().min(1),
  lineCount: z.number().int().nonnegative(),
  totalUnits: z.number().int().nonnegative(),
  currency: z.literal('ETB'),
  merchandiseSubtotalAmount: QuoteMoneySchema,
  taxAmount: QuoteMoneySchema,
  shippingAmount: QuoteMoneySchema,
  totalAmount: QuoteMoneySchema,
  vatIncluded: z.boolean(),
  quoteFingerprint: QuoteFingerprintSchema,
});
export type CheckoutQuoteCart = z.infer<typeof CheckoutQuoteCartSchema>;

export const CheckoutQuoteTotalsSchema = z.object({
  lineCount: z.number().int().nonnegative(),
  totalUnits: z.number().int().nonnegative(),
  currency: z.literal('ETB'),
  merchandiseSubtotalAmount: QuoteMoneySchema,
  taxAmount: QuoteMoneySchema,
  shippingAmount: QuoteMoneySchema,
  totalAmount: QuoteMoneySchema,
});
export type CheckoutQuoteTotals = z.infer<typeof CheckoutQuoteTotalsSchema>;

/** Server-authoritative checkout quote across all non-empty active seller carts. */
export const CheckoutQuoteResponseSchema = z.object({
  quoteFingerprint: QuoteFingerprintSchema,
  generatedAt: z.iso.datetime(),
  currency: z.literal('ETB'),
  priceTaxTreatment: z.enum(['inclusive', 'exclusive']),
  vatRate: VatRateSchema,
  carts: z.array(CheckoutQuoteCartSchema),
  totals: CheckoutQuoteTotalsSchema,
});
export type CheckoutQuoteResponse = z.infer<typeof CheckoutQuoteResponseSchema>;
