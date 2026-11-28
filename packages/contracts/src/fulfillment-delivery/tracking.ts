import { z } from 'zod';
import {
  DeliveryConfirmationIdSchema,
  ShipmentIdSchema,
  TrackingEventIdSchema,
} from './identifiers';

/** Closed set of operational tracking event families. */
export const TrackingEventTypeSchema = z.enum([
  'shipment_accepted',
  'arrived_at_facility',
  'departed_facility',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'exception',
  'correction',
]);
export type TrackingEventType = z.infer<typeof TrackingEventTypeSchema>;

/** Authorized request to append one observational tracking event. */
export const AppendTrackingEventRequestSchema = z.object({
  eventType: TrackingEventTypeSchema,
  eventTime: z.iso.datetime().optional(),
  location: z.string().trim().min(1).max(255).optional(),
  description: z.string().trim().min(1).max(1000).optional(),
});
export type AppendTrackingEventRequest = z.infer<typeof AppendTrackingEventRequestSchema>;

/** Append-only tracking event view safe for customer/tenant/platform reads. */
export const TrackingEventViewSchema = z.object({
  id: TrackingEventIdSchema,
  shipmentId: ShipmentIdSchema,
  eventType: TrackingEventTypeSchema,
  eventTime: z.iso.datetime(),
  location: z.string().max(255).optional(),
  description: z.string().max(1000).optional(),
  recordedAt: z.iso.datetime(),
});
export type TrackingEventView = z.infer<typeof TrackingEventViewSchema>;

/** Authorized request to record immutable delivery confirmation. */
export const RecordDeliveryConfirmationRequestSchema = z.object({
  deliveredAt: z.iso.datetime().optional(),
  recipientName: z.string().trim().min(1).max(255).optional(),
  proofOfDelivery: z.record(z.string(), z.unknown()).optional(),
});
export type RecordDeliveryConfirmationRequest = z.infer<
  typeof RecordDeliveryConfirmationRequestSchema
>;

/** Immutable delivery confirmation view. */
export const DeliveryConfirmationViewSchema = z.object({
  id: DeliveryConfirmationIdSchema,
  shipmentId: ShipmentIdSchema,
  deliveredAt: z.iso.datetime(),
  recipientName: z.string().max(255).optional(),
  proofOfDelivery: z.record(z.string(), z.unknown()).optional(),
  createdAt: z.iso.datetime(),
});
export type DeliveryConfirmationView = z.infer<typeof DeliveryConfirmationViewSchema>;

/** Customer/tenant/platform tracking timeline for one shipment. */
export const ShipmentTrackingViewSchema = z.object({
  shipmentId: ShipmentIdSchema,
  events: z.array(TrackingEventViewSchema),
  deliveryConfirmation: DeliveryConfirmationViewSchema.optional(),
});
export type ShipmentTrackingView = z.infer<typeof ShipmentTrackingViewSchema>;
