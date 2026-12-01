import { z } from 'zod';

export function normalizeEthiopianPhone(value: string): string | undefined {
  if (!/^[+\d\s().-]+$/.test(value)) return undefined;
  const compact = value.replace(/[\s().-]/g, '');
  const national = compact.startsWith('+251')
    ? compact.slice(4)
    : compact.startsWith('0')
      ? compact.slice(1)
      : compact;
  return /^[79]\d{8}$/.test(national) ? `+251${national}` : undefined;
}

export const EthiopianPhoneSchema = z.string().transform((value, context) => {
  const normalized = normalizeEthiopianPhone(value);
  if (normalized) return normalized;
  context.addIssue({
    code: 'custom',
    message: 'Enter a valid Ethiopian mobile number, such as 0911223344.',
  });
  return z.NEVER;
});

export function formatPhone(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const normalized = normalizeEthiopianPhone(value);
  return normalized?.replace(/^(\+251)(\d{2})(\d{3})(\d{4})$/, '$1 $2 $3 $4');
}

/**
 * Currency amount with precision.
 *
 * @remarks
 * - Uses Decimal(12, 2) precision for currency
 * - Handles potentially large numbers in spare parts transactions
 * - Supports values up to 99,999,999,999.99 ETB
 * - String-coerced to prevent float precision errors
 * - Scope: checkout pricing and financial calculations
 */
export const CurrencyAmountSchema = z
  .string()
  .regex(/^\d{1,11}(\.\d{1,2})?$/, {
    message:
      'Amount must be a valid decimal with maximum 2 decimal places and value <== 99,999,999,999.99',
  })
  .transform((val) => {
    // ensure exactly 2 decimal places for db consistency
    const num = parseFloat(val);
    if (isNaN(num) || num < 0 || num > 99999999999.99) {
      throw new Error('Invalid currency amount');
    }
    return num.toFixed(2);
  });
export type CurrencyAmount = z.infer<typeof CurrencyAmountSchema>;

/**
 * Order status code.
 *
 * @remarks
 * - String-based status codes per architectural rule (no enums)
 * - Supports future states without schema migrations
 * - Used for order state machine transitions
 * - Scope: order lifecycle management
 */
export const OrderStatusCodeSchema = z.string().min(1);
export type OrderStatusCode = z.infer<typeof OrderStatusCodeSchema>;

/**
 * Cart status code.
 *
 * @remarks
 * - String-based status codes per architectural rule (no enums)
 * - Supports future states without schema migrations
 * - Used for cart lifecycle management
 * - Scope: cart lifecycle management
 */
export const CartStatusCodeSchema = z.string().min(1);
export type CartStatusCode = z.infer<typeof CartStatusCodeSchema>;

/**
 * Order quantity.
 *
 * @remarks
 * - Whole, non-negative quantities for order items
 * - Represents committed purchase quantities
 * - Scope: order line item quantities
 */
export const OrderQuantitySchema = z.number().int().min(1);
export type OrderQuantity = z.infer<typeof OrderQuantitySchema>;

/**
 * Cart quantity.
 *
 * @remarks
 * - Whole, non-negative quantities for cart items
 * - Represents intended purchase quantities
 * - Scope: cart item quantities
 */
export const CartQuantitySchema = z.number().int().min(1);
export type CartQuantity = z.infer<typeof CartQuantitySchema>;

/**
 * Pricing snapshot metadata.
 *
 * @remarks
 * - Stores pricing context at moment of order creation
 * - Includes tax rates, discount information, etc.
 * - Immutable once captured for audit purposes
 * - Scope: order pricing audit trail
 */
export const PricingMetadataSchema = z.record(z.string(), z.unknown()).optional();
export type PricingMetadata = z.infer<typeof PricingMetadataSchema>;
