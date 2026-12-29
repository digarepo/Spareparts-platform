import { z } from 'zod';
import {
  FulfillmentIdSchema,
  FulfillmentItemIdSchema,
  FulfillmentOrderIdSchema,
  FulfillmentOrderItemIdSchema,
  FulfillmentTenantIdSchema,
} from './identifiers';

/** Explicit fulfillment execution method selected at creation. */
export const FulfillmentMethodSchema = z.enum(['carrier_delivery', 'in_store_pickup']);
export type FulfillmentMethod = z.infer<typeof FulfillmentMethodSchema>;

/** Closed fulfillment preparation/execution lifecycle states. */
export const FulfillmentStatusSchema = z.enum([
  'created',
  'processing',
  'packed',
  'ready_for_pickup',
  'dispatched',
  'completed',
  'cancelled',
]);
export type FulfillmentStatus = z.infer<typeof FulfillmentStatusSchema>;

const CARRIER_FULFILLMENT_TRANSITIONS: Readonly<
  Record<FulfillmentStatus, readonly FulfillmentStatus[]>
> = {
  created: ['processing', 'cancelled'],
  processing: ['packed', 'cancelled'],
  packed: ['dispatched', 'cancelled'],
  ready_for_pickup: [],
  dispatched: ['completed'],
  completed: [],
  cancelled: [],
};

const PICKUP_FULFILLMENT_TRANSITIONS: Readonly<
  Record<FulfillmentStatus, readonly FulfillmentStatus[]>
> = {
  created: ['processing', 'cancelled'],
  processing: ['packed', 'cancelled'],
  packed: ['ready_for_pickup', 'cancelled'],
  ready_for_pickup: ['completed', 'cancelled'],
  dispatched: [],
  completed: [],
  cancelled: [],
};

/** Returns whether a fulfillment lifecycle transition is explicitly permitted for its method. */
export function isValidFulfillmentStatusTransition(
  from: FulfillmentStatus,
  to: FulfillmentStatus,
  method: FulfillmentMethod = 'carrier_delivery',
): boolean {
  const transitions =
    method === 'in_store_pickup' ? PICKUP_FULFILLMENT_TRANSITIONS : CARRIER_FULFILLMENT_TRANSITIONS;
  return transitions[from].includes(to);
}

/** Positive quantity bounded to a defensive operational maximum. */
export const FulfillmentQuantitySchema = z.number().int().positive().max(1_000_000);
export type FulfillmentQuantity = z.infer<typeof FulfillmentQuantitySchema>;

/** One requested order-line quantity in a fulfillment composition. */
export const FulfillmentItemInputSchema = z.object({
  orderItemId: FulfillmentOrderItemIdSchema,
  quantity: FulfillmentQuantitySchema,
});
export type FulfillmentItemInput = z.infer<typeof FulfillmentItemInputSchema>;

/** Tenant request to create a fulfillment for an existing order. */
export const CreateFulfillmentRequestSchema = z
  .object({
    orderId: FulfillmentOrderIdSchema,
    method: FulfillmentMethodSchema.default('carrier_delivery'),
    items: z.array(FulfillmentItemInputSchema).min(1).max(100),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .superRefine((value, context) => {
    const seen = new Set<string>();
    for (const item of value.items) {
      if (seen.has(item.orderItemId)) {
        context.addIssue({
          code: 'custom',
          message: 'Duplicate order item in fulfillment composition',
          path: ['items'],
        });
      }
      seen.add(item.orderItemId);
    }
  });
export type CreateFulfillmentRequest = z.infer<typeof CreateFulfillmentRequestSchema>;

/** Explicit fulfillment state-transition command. */
export const TransitionFulfillmentRequestSchema = z.object({
  status: FulfillmentStatusSchema,
  reason: z.string().trim().min(1).max(500).optional(),
});
export type TransitionFulfillmentRequest = z.infer<typeof TransitionFulfillmentRequestSchema>;

/** Lightweight privacy-safe tenant fulfillment list row. */
export const TenantFulfillmentListItemSchema = z.object({
  id: FulfillmentIdSchema,
  orderId: FulfillmentOrderIdSchema,
  method: FulfillmentMethodSchema,
  status: FulfillmentStatusSchema,
  itemCount: z.number().int().nonnegative(),
  /** Total ordered units covered by this fulfillment across all lines. */
  totalUnits: z.number().int().nonnegative(),
  /**
   * Product-first identification anchor: this fulfillment's first line
   * snapshot. Merchants recognize work by what is being prepared, never by
   * method labels or internal identifiers. Null only for corrupt records
   * with no lines, which fail closed elsewhere.
   */
  firstLine: z
    .object({
      productName: z.string().min(1),
      variantName: z.string().min(1),
      quantity: z.number().int().positive(),
    })
    .nullable(),
  /**
   * Number of live (non-cancelled) fulfillments on the same order. Greater
   * than one means the order is split across multiple jobs, which the
   * presentation must distinguish.
   */
  orderFulfillmentCount: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type TenantFulfillmentListItem = z.infer<typeof TenantFulfillmentListItemSchema>;

/** Paginated tenant fulfillment list envelope. */
export const TenantFulfillmentListResponseSchema = z.object({
  fulfillments: z.array(TenantFulfillmentListItemSchema),
  pagination: z.object({
    page: z.number().int().min(1),
    limit: z.number().int().min(1).max(100),
    total: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
  }),
});
export type TenantFulfillmentListResponse = z.infer<typeof TenantFulfillmentListResponseSchema>;

/** Tenant/platform-safe fulfillment item view. */
export const FulfillmentItemViewSchema = z.object({
  id: FulfillmentItemIdSchema,
  orderItemId: FulfillmentOrderItemIdSchema,
  quantity: FulfillmentQuantitySchema,
  createdAt: z.iso.datetime(),
});
export type FulfillmentItemView = z.infer<typeof FulfillmentItemViewSchema>;

/** Append-only fulfillment transition audit view. */
export const FulfillmentStatusHistoryViewSchema = z.object({
  id: z.ulid(),
  fromStatus: FulfillmentStatusSchema.optional(),
  toStatus: FulfillmentStatusSchema,
  actorId: z.string().min(1).max(128).optional(),
  actorType: z.string().min(1).max(64),
  reason: z.string().max(500).optional(),
  occurredAt: z.iso.datetime(),
});
export type FulfillmentStatusHistoryView = z.infer<typeof FulfillmentStatusHistoryViewSchema>;

/** Tenant/platform-safe fulfillment view. */
export const FulfillmentViewSchema = z.object({
  id: FulfillmentIdSchema,
  tenantId: FulfillmentTenantIdSchema,
  orderId: FulfillmentOrderIdSchema,
  method: FulfillmentMethodSchema,
  status: FulfillmentStatusSchema,
  items: z.array(FulfillmentItemViewSchema),
  statusHistory: z.array(FulfillmentStatusHistoryViewSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type FulfillmentView = z.infer<typeof FulfillmentViewSchema>;
