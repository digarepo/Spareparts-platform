import { z } from 'zod';
import {
  FulfillmentMethodSchema,
  FulfillmentStatusSchema,
} from '../fulfillment-delivery/fulfillment';
import { OrderCollectionViewSchema } from './order-collection';

const decimalAmount = z.string().regex(/^\d+(\.\d{1,2})?$/);
const isoDateTime = z.string().datetime();
const ulidLike = z.string().min(1);

/** Privacy-safe tenant order list row. Customer identity and addresses are intentionally absent. */
export const TenantOrderSummarySchema = z.object({
  id: ulidLike,
  status: z.string().min(1),
  createdAt: isoDateTime,
  totalAmount: decimalAmount,
  /** Total ordered units across all lines. This is not the number of lines. */
  totalItems: z.number().int().nonnegative(),
  /** Number of distinct authoritative order lines. */
  lineCount: z.number().int().nonnegative(),
  paymentStatus: z.string().min(1),
  fulfillmentStatus: z.string().min(1),
  /**
   * Number of non-cancelled fulfillment records. Zero means no delivery
   * evidence exists, which the presentation must distinguish from work
   * that has simply not started; the rollup alone cannot separate them.
   */
  liveFulfillmentCount: z.number().int().nonnegative(),
  /**
   * Product-first identification anchor: the order's first line snapshot.
   * Merchants recognize orders by what was bought, never by identifiers.
   * Null only for corrupt orders with no lines, which fail closed elsewhere.
   */
  firstLine: z
    .object({
      productName: z.string().min(1),
      variantName: z.string().min(1),
      quantity: z.number().int().positive(),
    })
    .nullable(),
  /**
   * When the requesting staff account last opened this order's authorized
   * detail. Null means the order is unviewed by this account and reads as
   * new. Scoped to the viewer: other staff and tenants hold independent rows.
   */
  lastViewedAt: isoDateTime.nullable(),
});
export type TenantOrderSummary = z.infer<typeof TenantOrderSummarySchema>;

export const TenantOrderListResponseSchema = z.object({
  orders: z.array(TenantOrderSummarySchema),
  pagination: z.object({
    page: z.number().int().min(1),
    limit: z.number().int().min(1).max(100),
    total: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
  }),
});
export type TenantOrderListResponse = z.infer<typeof TenantOrderListResponseSchema>;

export const TenantOrderItemSchema = z.object({
  id: ulidLike,
  catalogVariantId: ulidLike,
  productName: z.string().min(1),
  variantName: z.string().min(1),
  quantity: z.number().int().positive(),
  unitPrice: decimalAmount,
  totalPrice: decimalAmount,
  /**
   * Quantity already committed to non-cancelled fulfillments.
   * The remaining fulfillable quantity is quantity minus fulfilledQuantity.
   */
  fulfilledQuantity: z.number().int().nonnegative(),
});
export type TenantOrderItem = z.infer<typeof TenantOrderItemSchema>;

export const TenantOrderTimelineEntrySchema = z.object({
  id: ulidLike,
  previousStatus: z.string().nullable(),
  newStatus: z.string().min(1),
  actorType: z.string().min(1),
  reason: z.string().nullable(),
  changedAt: isoDateTime,
});
export type TenantOrderTimelineEntry = z.infer<typeof TenantOrderTimelineEntrySchema>;

/** Privacy-safe order-scoped fulfillment row for merchant navigation and remainder computation. */
export const TenantOrderFulfillmentSchema = z.object({
  id: ulidLike,
  method: FulfillmentMethodSchema,
  status: FulfillmentStatusSchema,
  itemCount: z.number().int().nonnegative(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type TenantOrderFulfillment = z.infer<typeof TenantOrderFulfillmentSchema>;

/** Tenant order detail restricted to tenant-operational facts. */
export const TenantOrderDetailResponseSchema = TenantOrderSummarySchema.extend({
  items: z.array(TenantOrderItemSchema),
  fulfillments: z.array(TenantOrderFulfillmentSchema),
  timeline: z.array(TenantOrderTimelineEntrySchema),
  currency: z.string().min(3).max(3),
  subtotalAmount: decimalAmount,
  taxAmount: decimalAmount,
  shippingAmount: decimalAmount,
  /**
   * Whether the persisted subtotal is VAT-inclusive. When true, `taxAmount`
   * is the informational VAT component already contained in the subtotal and
   * the total decomposes as subtotal + shipping. When false the total
   * decomposes as subtotal + tax + shipping. Optional because historical
   * order snapshots predate explicit treatment persistence and are never
   * retrospectively recalculated.
   */
  vatIncluded: z.boolean().optional(),
  /** Explicit tax treatment recorded at order placement, when known. */
  priceTaxTreatment: z.enum(['inclusive', 'exclusive']).optional(),
  /**
   * Latest cash-on-delivery collection record for the order, when any.
   * A `reversed` collection means the obligation is open again: the order
   * may keep `completed` status (delivery history is preserved) while its
   * financial side is flagged outstanding until re-collected.
   */
  collection: OrderCollectionViewSchema.nullable().optional(),
  /**
   * Payment method recorded on the order contract at checkout
   * (`cash_on_delivery`, `mobile_money`, ...). Drives whether cash
   * collection recording is offered; absent on legacy orders.
   */
  paymentMethodId: z.string().optional(),
});
export type TenantOrderDetailResponse = z.infer<typeof TenantOrderDetailResponseSchema>;

/**
 * Governed tenant order transition. The target set covers the explicit forward
 * lifecycle (confirmation, preparation, shipment, completion) plus cancellation
 * and failure marking; the server-side state machine rejects illegal or backward
 * transitions. Order status never changes as a side effect of fulfillment or
 * payment operations: every mutation is an explicit attributable action here.
 */
export const TenantOrderTransitionRequestSchema = z.object({
  targetStatus: z.enum(['confirmed', 'cancelled', 'in_progress', 'shipped', 'completed', 'failed']),
  reason: z.string().min(10).max(500),
});
export type TenantOrderTransitionRequest = z.infer<typeof TenantOrderTransitionRequestSchema>;

export const TenantOrderTransitionResponseSchema = z.object({
  success: z.boolean(),
  orderId: ulidLike,
  previousStatus: z.string().min(1),
  newStatus: z.string().min(1),
  auditReference: ulidLike,
  correlationReference: z.string().min(1),
});
export type TenantOrderTransitionResponse = z.infer<typeof TenantOrderTransitionResponseSchema>;
