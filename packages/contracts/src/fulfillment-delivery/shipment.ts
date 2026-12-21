import { z } from 'zod';
import {
  FulfillmentIdSchema,
  FulfillmentItemIdSchema,
  FulfillmentTenantIdSchema,
  ShipmentIdSchema,
  ShipmentItemIdSchema,
} from './identifiers';
import { FulfillmentQuantitySchema } from './fulfillment';

/** Closed shipment transport lifecycle states. */
export const ShipmentStatusSchema = z.enum([
  'created',
  'handed_to_carrier',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'failed',
]);
export type ShipmentStatus = z.infer<typeof ShipmentStatusSchema>;

const SHIPMENT_TRANSITIONS: Readonly<Record<ShipmentStatus, readonly ShipmentStatus[]>> = {
  created: ['handed_to_carrier', 'failed'],
  handed_to_carrier: ['in_transit', 'failed'],
  in_transit: ['out_for_delivery', 'failed'],
  out_for_delivery: ['delivered', 'failed'],
  delivered: [],
  failed: [],
};

/** Returns whether a shipment transport transition is explicitly permitted. */
export function isValidShipmentStatusTransition(from: ShipmentStatus, to: ShipmentStatus): boolean {
  return SHIPMENT_TRANSITIONS[from].includes(to);
}

/** Explicit carrier name or carrier-family identifier. */
export const CarrierSchema = z.string().trim().min(1).max(120);
export type Carrier = z.infer<typeof CarrierSchema>;

/** Opaque carrier-owned tracking reference. */
export const TrackingNumberSchema = z.string().trim().min(1).max(120);
export type TrackingNumber = z.infer<typeof TrackingNumberSchema>;

/** Requested quantity from one fulfillment item included in a shipment. */
export const ShipmentItemInputSchema = z.object({
  fulfillmentItemId: FulfillmentItemIdSchema,
  quantity: FulfillmentQuantitySchema,
});
export type ShipmentItemInput = z.infer<typeof ShipmentItemInputSchema>;

/** Tenant request to create one bounded shipment from a fulfillment. */
export const CreateShipmentRequestSchema = z
  .object({
    fulfillmentId: FulfillmentIdSchema,
    carrier: CarrierSchema,
    trackingNumber: TrackingNumberSchema.optional(),
    shippingService: z.string().trim().min(1).max(120).optional(),
    items: z.array(ShipmentItemInputSchema).min(1).max(100),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .superRefine((value, context) => {
    const seen = new Set<string>();
    for (const item of value.items) {
      if (seen.has(item.fulfillmentItemId)) {
        context.addIssue({
          code: 'custom',
          message: 'Duplicate fulfillment item in shipment composition',
          path: ['items'],
        });
      }
      seen.add(item.fulfillmentItemId);
    }
  });
export type CreateShipmentRequest = z.infer<typeof CreateShipmentRequestSchema>;

/** Explicit shipment state-transition command. */
export const TransitionShipmentRequestSchema = z.object({
  status: ShipmentStatusSchema,
  reason: z.string().trim().min(1).max(500).optional(),
});
export type TransitionShipmentRequest = z.infer<typeof TransitionShipmentRequestSchema>;

/**
 * Physical disposition recorded when goods from a failed shipment come back
 * to merchant custody, or are confirmed never to return.
 *
 * @remarks `restocked` means the goods were physically received and inspected,
 * so they return to allocated stock and can be re-shipped. `damaged` and
 * `lost` are writeoffs: the units stay consumed and never re-enter sellable
 * or allocated inventory.
 */
export const ShipmentReturnDispositionSchema = z.enum(['restocked', 'damaged', 'lost']);
export type ShipmentReturnDisposition = z.infer<typeof ShipmentReturnDispositionSchema>;

/** One shipment item's returned quantity and its physical disposition. */
export const ShipmentReturnItemInputSchema = z.object({
  shipmentItemId: ShipmentItemIdSchema,
  quantity: FulfillmentQuantitySchema,
  disposition: ShipmentReturnDispositionSchema,
});
export type ShipmentReturnItemInput = z.infer<typeof ShipmentReturnItemInputSchema>;

/**
 * Tenant command recording the physical outcome of goods on a failed
 * shipment. Cumulative recorded quantities per shipment item may never exceed
 * the shipped quantity.
 */
export const RecordShipmentReturnRequestSchema = z
  .object({
    items: z.array(ShipmentReturnItemInputSchema).min(1).max(100),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .superRefine((value, context) => {
    const seen = new Set<string>();
    for (const item of value.items) {
      if (seen.has(item.shipmentItemId)) {
        context.addIssue({
          code: 'custom',
          message: 'Duplicate shipment item in return recording',
          path: ['items'],
        });
      }
      seen.add(item.shipmentItemId);
    }
  });
export type RecordShipmentReturnRequest = z.infer<typeof RecordShipmentReturnRequestSchema>;

/** Append-only physical return receipt for one shipment item. */
export const ShipmentItemReturnViewSchema = z.object({
  id: z.ulid(),
  shipmentItemId: ShipmentItemIdSchema,
  quantity: FulfillmentQuantitySchema,
  disposition: ShipmentReturnDispositionSchema,
  actorId: z.string().min(1).max(128).optional(),
  actorType: z.string().min(1).max(64),
  reason: z.string().max(500).optional(),
  createdAt: z.iso.datetime(),
});
export type ShipmentItemReturnView = z.infer<typeof ShipmentItemReturnViewSchema>;

/** Tenant/platform-safe shipment item view. */
export const ShipmentItemViewSchema = z.object({
  id: ShipmentItemIdSchema,
  fulfillmentItemId: FulfillmentItemIdSchema,
  quantity: FulfillmentQuantitySchema,
  returns: z.array(ShipmentItemReturnViewSchema),
  createdAt: z.iso.datetime(),
});
export type ShipmentItemView = z.infer<typeof ShipmentItemViewSchema>;

/** Append-only shipment transition audit view. */
export const ShipmentStatusHistoryViewSchema = z.object({
  id: z.ulid(),
  fromStatus: ShipmentStatusSchema.optional(),
  toStatus: ShipmentStatusSchema,
  actorId: z.string().min(1).max(128).optional(),
  actorType: z.string().min(1).max(64),
  reason: z.string().max(500).optional(),
  occurredAt: z.iso.datetime(),
});
export type ShipmentStatusHistoryView = z.infer<typeof ShipmentStatusHistoryViewSchema>;

/** Tenant/platform-safe shipment view. Raw customer data is not embedded. */
export const ShipmentViewSchema = z.object({
  id: ShipmentIdSchema,
  tenantId: FulfillmentTenantIdSchema,
  fulfillmentId: FulfillmentIdSchema,
  carrier: CarrierSchema,
  trackingNumber: TrackingNumberSchema.optional(),
  shippingService: z.string().min(1).max(120).optional(),
  status: ShipmentStatusSchema,
  items: z.array(ShipmentItemViewSchema),
  statusHistory: z.array(ShipmentStatusHistoryViewSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ShipmentView = z.infer<typeof ShipmentViewSchema>;
