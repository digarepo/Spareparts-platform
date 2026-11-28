import { z } from 'zod';
import {
  BuyerReceiptConfirmationIdSchema,
  FulfillmentIdSchema,
  FulfillmentOrderIdSchema,
  FulfillmentTenantIdSchema,
  ShipmentIdSchema,
} from './identifiers';
import { ShipmentStatusSchema } from './shipment';
import { DeliveryConfirmationViewSchema, TrackingEventViewSchema } from './tracking';
import { FulfillmentMethodSchema, FulfillmentStatusSchema } from './fulfillment';

/** Opaque customer identity, including synthetic guest customer identifiers. */
export const BuyerCustomerIdSchema = z.string().min(1).max(128);
export type BuyerCustomerId = z.infer<typeof BuyerCustomerIdSchema>;

/** Buyer request to explicitly confirm receipt of a complete order. */
export const ConfirmOrderReceiptRequestSchema = z.object({
  note: z.string().trim().min(1).max(1000).optional(),
});
export type ConfirmOrderReceiptRequest = z.infer<typeof ConfirmOrderReceiptRequestSchema>;

/** Immutable buyer receipt confirmation fact. */
export const BuyerReceiptConfirmationViewSchema = z.object({
  id: BuyerReceiptConfirmationIdSchema,
  orderId: FulfillmentOrderIdSchema,
  tenantId: FulfillmentTenantIdSchema,
  customerId: BuyerCustomerIdSchema,
  note: z.string().max(1000).optional(),
  confirmedAt: z.iso.datetime(),
});
export type BuyerReceiptConfirmationView = z.infer<typeof BuyerReceiptConfirmationViewSchema>;

/** Machine-safe outcome of the policy-governed escrow release attempt. */
export const ReceiptEscrowReleaseStatusSchema = z.enum([
  'released',
  'already_released',
  'already_resolved',
  'not_found',
]);
export type ReceiptEscrowReleaseStatus = z.infer<typeof ReceiptEscrowReleaseStatusSchema>;

/** Customer-safe receipt confirmation response with bounded escrow outcome evidence. */
export const ConfirmOrderReceiptResponseSchema = z.object({
  confirmation: BuyerReceiptConfirmationViewSchema,
  idempotentReplay: z.boolean(),
  escrowRelease: z.object({
    status: ReceiptEscrowReleaseStatusSchema,
    escrowId: z.ulid().optional(),
  }),
});
export type ConfirmOrderReceiptResponse = z.infer<typeof ConfirmOrderReceiptResponseSchema>;

/** Customer-safe fulfillment progress summary within one order. */
export const OrderFulfillmentTrackingSummarySchema = z.object({
  id: FulfillmentIdSchema,
  method: FulfillmentMethodSchema,
  status: FulfillmentStatusSchema,
});
export type OrderFulfillmentTrackingSummary = z.infer<typeof OrderFulfillmentTrackingSummarySchema>;

/** Customer-safe shipment progress and append-only tracking evidence. */
export const OrderShipmentTrackingViewSchema = z.object({
  id: ShipmentIdSchema,
  fulfillmentId: FulfillmentIdSchema,
  carrier: z.string().min(1).max(120),
  trackingNumber: z.string().max(120).optional(),
  shippingService: z.string().max(120).optional(),
  status: ShipmentStatusSchema,
  events: z.array(TrackingEventViewSchema),
  deliveryConfirmation: DeliveryConfirmationViewSchema.optional(),
});
export type OrderShipmentTrackingView = z.infer<typeof OrderShipmentTrackingViewSchema>;

/** Customer/tenant/platform-safe order-level logistics tracking view. */
export const OrderTrackingViewSchema = z.object({
  orderId: FulfillmentOrderIdSchema,
  fulfillments: z.array(OrderFulfillmentTrackingSummarySchema),
  shipments: z.array(OrderShipmentTrackingViewSchema),
  receiptConfirmation: BuyerReceiptConfirmationViewSchema.optional(),
});
export type OrderTrackingView = z.infer<typeof OrderTrackingViewSchema>;
