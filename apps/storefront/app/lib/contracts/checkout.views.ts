import { z } from 'zod';

/**
 * Storefront-safe checkout/order view schemas (STOREUI12-003).
 *
 * @remarks
 * - Wire shapes: timestamps arrive as ISO strings, amounts as the
 *   contracts' `CurrencyAmount` string ("123.45").
 * - Cart itself is client-side intent; these cover server responses only.
 */

const IsoDate = z.string();

export const AddressViewSchema = z.object({
  street: z.string().min(1),
  city: z.string().min(1),
  state: z.string().min(1),
  postalCode: z.string().optional(),
  subCity: z.string().optional(),
  woreda: z.string().optional(),
  country: z.string().min(2).max(2),
  phoneNumber: z.string().optional(),
  alternativePhoneNumber: z.string().optional(),
});
export type AddressView = z.infer<typeof AddressViewSchema>;

export const OrderItemViewSchema = z.object({
  id: z.string().min(1),
  orderId: z.string().min(1),
  tenantId: z.string().min(1),
  catalogVariantId: z.string().min(1),
  inventoryReservationId: z.string().nullish(),
  quantity: z.number().int().min(1),
  unitPrice: z.string(),
  totalPrice: z.string(),
  productName: z.string(),
  variantName: z.string(),
  variantAttributes: z.record(z.string(), z.unknown()).nullish(),
  pricingMetadata: z.record(z.string(), z.unknown()).optional(),
  createdAt: IsoDate,
});
export type OrderItemView = z.infer<typeof OrderItemViewSchema>;

/**
 * Customer-safe status transition evidence.
 *
 * @remarks The server strips actor references and tenant free-text reasons;
 * only the reached status and its time cross the boundary.
 */
export const OrderStatusHistoryEntryViewSchema = z.object({
  status: z.string().min(1),
  changedAt: IsoDate,
});
export type OrderStatusHistoryEntryView = z.infer<typeof OrderStatusHistoryEntryViewSchema>;

/**
 * Customer-safe payment coverage projection.
 *
 * @remarks Answers only whether the financial obligation is covered. It
 * never implies fulfillment, delivery, or order completion.
 */
export const OrderPaymentCoverageViewSchema = z.object({
  coverageStatus: z.enum(['insufficient', 'partial', 'complete']),
  amountDueMinor: z.number().int().nonnegative().safe(),
  amountCoveredMinor: z.number().int().nonnegative().safe(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  evaluatedAt: IsoDate,
});
export type OrderPaymentCoverageView = z.infer<typeof OrderPaymentCoverageViewSchema>;

/**
 * Customer-safe cash-on-delivery collection state: whether the seller
 * recorded receiving the cash for this obligation. Actor internals are
 * stripped server-side; a reversed record means the record was corrected
 * and the obligation is open again — never a refund.
 */
export const OrderCollectionSummaryViewSchema = z.object({
  status: z.enum(['recorded', 'reversed']),
  currency: z.string().regex(/^[A-Z]{3}$/),
  expectedAmount: z.string(),
  collectedAmount: z.string(),
  collectedAt: IsoDate,
  receiptReference: z.string().nullable().optional(),
});
export type OrderCollectionSummaryView = z.infer<typeof OrderCollectionSummaryViewSchema>;

export const OrderViewSchema = z.object({
  id: z.string().min(1),
  customerId: z.string().min(1),
  statusId: z.string().min(1),
  statusLabel: z.string(),
  items: z.array(OrderItemViewSchema),
  totalItems: z.number().int().nonnegative(),
  lineCount: z.number().int().nonnegative(),
  totals: z.object({
    subtotalAmount: z.string(),
    taxAmount: z.string(),
    shippingAmount: z.string(),
    totalAmount: z.string(),
    vatIncluded: z.boolean().optional(),
    priceTaxTreatment: z.enum(['inclusive', 'exclusive']).optional(),
  }),
  addresses: z.object({
    shipping: AddressViewSchema,
    billing: AddressViewSchema,
  }),
  timestamps: z.object({
    createdAt: IsoDate,
    updatedAt: IsoDate.optional(),
    confirmedAt: IsoDate.optional(),
    shippedAt: IsoDate.optional(),
    deliveredAt: IsoDate.optional(),
    completedAt: IsoDate.optional(),
    cancelledAt: IsoDate.optional(),
    estimatedShipAt: IsoDate.optional(),
  }),
  statusHistory: z.array(OrderStatusHistoryEntryViewSchema).optional(),
  paymentCoverage: OrderPaymentCoverageViewSchema.optional(),
  collection: OrderCollectionSummaryViewSchema.optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type OrderView = z.infer<typeof OrderViewSchema>;

export const OrderListViewSchema = z.object({
  orders: z.array(OrderViewSchema),
  pagination: z.object({
    page: z.number().int(),
    limit: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
  }),
});
export type OrderListView = z.infer<typeof OrderListViewSchema>;

export const CheckoutStatusViewSchema = z.object({
  cartId: z.string(),
  status: z.enum(['eligible', 'converted', 'expired', 'not_found', 'access_denied']),
  eligible: z.boolean(),
  reasons: z.array(z.string()).optional(),
});
export type CheckoutStatusView = z.infer<typeof CheckoutStatusViewSchema>;

const CheckoutQuoteFingerprintViewSchema = z.string().regex(/^[a-f0-9]{64}$/);

export const CheckoutQuoteCartViewSchema = z.object({
  cartId: z.string().min(1),
  tenantId: z.string().min(1),
  tenantName: z.string().min(1),
  lineCount: z.number().int().nonnegative(),
  totalUnits: z.number().int().nonnegative(),
  currency: z.literal('ETB'),
  merchandiseSubtotalAmount: z.string(),
  taxAmount: z.string(),
  shippingAmount: z.string(),
  totalAmount: z.string(),
  vatIncluded: z.boolean(),
  quoteFingerprint: CheckoutQuoteFingerprintViewSchema,
});
export type CheckoutQuoteCartView = z.infer<typeof CheckoutQuoteCartViewSchema>;

export const CheckoutQuoteViewSchema = z.object({
  quoteFingerprint: CheckoutQuoteFingerprintViewSchema,
  generatedAt: IsoDate,
  currency: z.literal('ETB'),
  priceTaxTreatment: z.enum(['inclusive', 'exclusive']),
  vatRate: z.string(),
  carts: z.array(CheckoutQuoteCartViewSchema),
  totals: z.object({
    lineCount: z.number().int().nonnegative(),
    totalUnits: z.number().int().nonnegative(),
    currency: z.literal('ETB'),
    merchandiseSubtotalAmount: z.string(),
    taxAmount: z.string(),
    shippingAmount: z.string(),
    totalAmount: z.string(),
  }),
});
export type CheckoutQuoteView = z.infer<typeof CheckoutQuoteViewSchema>;

/** Request body for POST /checkout/:cartId (server fills ids from auth). */
export const PlaceOrderViewSchema = z.object({
  shippingAddress: AddressViewSchema,
  billingAddress: AddressViewSchema,
  quoteFingerprint: CheckoutQuoteFingerprintViewSchema,
  metadata: z
    .object({
      paymentMethod: z.enum(['mobile_money', 'bank_transfer', 'cash_on_delivery', 'card']),
      deliveryNotes: z.string().max(500).optional(),
      promoCode: z.string().max(50).optional(),
    })
    .optional(),
});
export type PlaceOrderView = z.infer<typeof PlaceOrderViewSchema>;

export const AuthTokensViewSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().optional(),
});
export type AuthTokensView = z.infer<typeof AuthTokensViewSchema>;
