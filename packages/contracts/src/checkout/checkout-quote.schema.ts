import { z } from 'zod';

const decimalAmount = z.string().regex(/^\d+(\.\d{1,2})?$/);

/**
 * Server-computed checkout quote — the exact financial decomposition the
 * customer will be charged, produced by the same totals authority used at
 * order conversion. Prices are VAT-inclusive; `taxAmount` is the informational
 * VAT component already contained in the subtotal, never added on top.
 */
export const CheckoutQuoteCartSchema = z.object({
  cartId: z.string().min(1),
  tenantId: z.string().min(1),
  tenantName: z.string().nullable(),
  itemCount: z.number().int().nonnegative(),
  currency: z.literal('ETB'),
  subtotalAmount: decimalAmount,
  taxAmount: decimalAmount,
  shippingAmount: decimalAmount,
  totalAmount: decimalAmount,
});
export type CheckoutQuoteCart = z.infer<typeof CheckoutQuoteCartSchema>;

export const CheckoutQuoteResponseSchema = z.object({
  carts: z.array(CheckoutQuoteCartSchema),
  totals: z.object({
    itemCount: z.number().int().nonnegative(),
    currency: z.literal('ETB'),
    subtotalAmount: decimalAmount,
    shippingAmount: decimalAmount,
    totalAmount: decimalAmount,
  }),
});
export type CheckoutQuoteResponse = z.infer<typeof CheckoutQuoteResponseSchema>;
