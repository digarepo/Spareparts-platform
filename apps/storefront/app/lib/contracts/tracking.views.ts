import { z } from 'zod';

/**
 * Storefront-safe order logistics tracking wire views.
 *
 * @remarks Mirrors the customer-safe `GET /orders/:orderId/tracking`
 * projection: fulfillment progress, shipments, append-only tracking events,
 * immutable delivery confirmations, and the buyer receipt confirmation fact.
 * Tracking is observational visibility only; it never redefines order state.
 */

const IsoDate = z.string();

export const TrackingEventViewSchema = z.object({
  id: z.string().min(1),
  shipmentId: z.string().min(1),
  eventType: z.enum([
    'shipment_accepted',
    'arrived_at_facility',
    'departed_facility',
    'in_transit',
    'out_for_delivery',
    'delivered',
    'exception',
    'correction',
  ]),
  eventTime: IsoDate,
  location: z.string().optional(),
  description: z.string().optional(),
  recordedAt: IsoDate,
});
export type TrackingEventView = z.infer<typeof TrackingEventViewSchema>;

export const DeliveryConfirmationViewSchema = z.object({
  id: z.string().min(1),
  shipmentId: z.string().min(1),
  deliveredAt: IsoDate,
  recipientName: z.string().optional(),
  createdAt: IsoDate,
});
export type DeliveryConfirmationView = z.infer<typeof DeliveryConfirmationViewSchema>;

export const ShipmentTrackingViewSchema = z.object({
  id: z.string().min(1),
  fulfillmentId: z.string().min(1),
  carrier: z.string().min(1),
  trackingNumber: z.string().optional(),
  shippingService: z.string().optional(),
  status: z.enum([
    'created',
    'handed_to_carrier',
    'in_transit',
    'out_for_delivery',
    'delivered',
    'failed',
  ]),
  events: z.array(TrackingEventViewSchema),
  deliveryConfirmation: DeliveryConfirmationViewSchema.optional(),
});
export type ShipmentTrackingView = z.infer<typeof ShipmentTrackingViewSchema>;

export const FulfillmentTrackingSummaryViewSchema = z.object({
  id: z.string().min(1),
  method: z.enum(['carrier_delivery', 'in_store_pickup']),
  status: z.enum([
    'created',
    'processing',
    'packed',
    'ready_for_pickup',
    'dispatched',
    'completed',
    'cancelled',
  ]),
});
export type FulfillmentTrackingSummaryView = z.infer<typeof FulfillmentTrackingSummaryViewSchema>;

export const BuyerReceiptConfirmationViewSchema = z.object({
  id: z.string().min(1),
  orderId: z.string().min(1),
  tenantId: z.string().min(1),
  customerId: z.string().min(1),
  note: z.string().optional(),
  confirmedAt: IsoDate,
});
export type BuyerReceiptConfirmationView = z.infer<typeof BuyerReceiptConfirmationViewSchema>;

export const OrderTrackingViewSchema = z.object({
  orderId: z.string().min(1),
  fulfillments: z.array(FulfillmentTrackingSummaryViewSchema),
  shipments: z.array(ShipmentTrackingViewSchema),
  receiptConfirmation: BuyerReceiptConfirmationViewSchema.optional(),
});
export type OrderTrackingView = z.infer<typeof OrderTrackingViewSchema>;

/** Customer-safe receipt confirmation response with bounded escrow outcome evidence. */
export const ConfirmOrderReceiptResponseViewSchema = z.object({
  confirmation: BuyerReceiptConfirmationViewSchema,
  idempotentReplay: z.boolean(),
  escrowRelease: z.object({
    status: z.enum(['released', 'already_released', 'already_resolved', 'not_found']),
  }),
});
export type ConfirmOrderReceiptResponseView = z.infer<typeof ConfirmOrderReceiptResponseViewSchema>;
