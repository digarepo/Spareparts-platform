import { z } from 'zod';

/**
 * Storefront-safe server-cart view schemas.
 *
 * @remarks
 * - Wire shapes only: timestamps arrive as ISO strings, monetary amounts
 *   as the contracts' currency strings.
 * - The server cart is the checkout authority; these schemas validate the
 *   session bootstrap, tenant-grouped cart views, sync outcomes, and the
 *   non-mutating validation report at the API boundary.
 */

const IsoDate = z.string();
const MoneyString = z.string();

/** Response shape of POST /carts/session for guest bootstrap. */
export const CartSessionResponseSchema = z.object({
  type: z.enum(['guest', 'customer']),
  sessionToken: z.string().min(1).optional(),
  expiresAt: IsoDate.optional(),
});
export type CartSessionResponse = z.infer<typeof CartSessionResponseSchema>;

/** A single line inside a server-side cart. */
export const ServerCartItemSchema = z.object({
  id: z.string().min(1),
  variantId: z.string().min(1),
  quantity: z.number().int().min(1),
  unitPrice: MoneyString,
  lineTotal: MoneyString,
  productName: z.string(),
  variantName: z.string(),
});
export type ServerCartItem = z.infer<typeof ServerCartItemSchema>;

/** One tenant's cart within the multi-tenant server cart view. */
export const TenantCartViewSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  tenantName: z.string(),
  status: z.string(),
  expiresAt: IsoDate.nullable(),
  items: z.array(ServerCartItemSchema),
  subtotal: MoneyString,
});
export type TenantCartView = z.infer<typeof TenantCartViewSchema>;

/** The full server cart view, grouped per tenant. */
export const ServerCartViewSchema = z.object({
  customerId: z.string(),
  carts: z.array(TenantCartViewSchema),
  itemCount: z.number().int(),
  grandTotal: MoneyString,
});
export type ServerCartView = z.infer<typeof ServerCartViewSchema>;

/** Per-line outcome of a sync request. */
export const SyncLineOutcomeSchema = z.object({
  variantId: z.string(),
  outcome: z.enum(['synced', 'unavailable', 'invalid']),
  tenantId: z.string().optional(),
  reason: z.string().optional(),
});
export type SyncLineOutcome = z.infer<typeof SyncLineOutcomeSchema>;

/** Response shape of PUT /carts/lines. */
export const SyncCartResponseSchema = z.object({
  cart: ServerCartViewSchema,
  outcomes: z.array(SyncLineOutcomeSchema),
});
export type SyncCartResponse = z.infer<typeof SyncCartResponseSchema>;

/** Per-line validation drift report entry. */
export const ValidationLineSchema = z.object({
  cartId: z.string(),
  cartItemId: z.string(),
  variantId: z.string(),
  tenantId: z.string(),
  productName: z.string(),
  variantName: z.string(),
  quantity: z.number().int(),
  observedUnitPrice: MoneyString,
  currentPrice: MoneyString.nullable(),
  /** Available stock when the API can determine it; null means unknown. */
  currentStock: z.number().nullable().optional(),
  status: z.enum(['ok', 'price_changed', 'unavailable', 'insufficient_stock']),
  issues: z.array(z.string()),
});
export type ValidationLine = z.infer<typeof ValidationLineSchema>;

/** Response shape of GET /carts/validate. */
export const CartValidationReportSchema = z.object({
  lines: z.array(ValidationLineSchema),
  checkoutReady: z.boolean(),
  hasLines: z.boolean(),
});
export type CartValidationReport = z.infer<typeof CartValidationReportSchema>;
