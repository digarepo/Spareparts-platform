import { z } from 'zod';
import {
  FulfillmentIdSchema,
  FulfillmentItemIdSchema,
  FulfillmentOrderIdSchema,
  FulfillmentOrderItemIdSchema,
  FulfillmentTenantIdSchema,
} from './identifiers';

/** Closed fulfillment preparation/execution lifecycle states. */
export const FulfillmentStatusSchema = z.enum([
  'created',
  'processing',
  'packed',
  'dispatched',
  'completed',
  'cancelled',
]);
export type FulfillmentStatus = z.infer<typeof FulfillmentStatusSchema>;

const FULFILLMENT_TRANSITIONS: Readonly<Record<FulfillmentStatus, readonly FulfillmentStatus[]>> = {
  created: ['processing', 'cancelled'],
  processing: ['packed', 'cancelled'],
  packed: ['dispatched', 'cancelled'],
  dispatched: ['completed'],
  completed: [],
  cancelled: [],
};

/** Returns whether a fulfillment lifecycle transition is explicitly permitted. */
export function isValidFulfillmentStatusTransition(
  from: FulfillmentStatus,
  to: FulfillmentStatus,
): boolean {
  return FULFILLMENT_TRANSITIONS[from].includes(to);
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
  status: FulfillmentStatusSchema,
  items: z.array(FulfillmentItemViewSchema),
  statusHistory: z.array(FulfillmentStatusHistoryViewSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type FulfillmentView = z.infer<typeof FulfillmentViewSchema>;
