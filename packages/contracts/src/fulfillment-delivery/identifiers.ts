import { z } from 'zod';

/**
 * Fulfillment and delivery identifiers.
 *
 * @remarks Internal logistics identifiers are always ULIDs. Carrier-owned
 * references remain opaque strings and never become internal identifiers.
 */

/** Stable identifier for one tenant-owned fulfillment execution record. */
export const FulfillmentIdSchema = z.ulid();
export type FulfillmentId = z.infer<typeof FulfillmentIdSchema>;

/** Stable identifier for one fulfilled order-line composition row. */
export const FulfillmentItemIdSchema = z.ulid();
export type FulfillmentItemId = z.infer<typeof FulfillmentItemIdSchema>;

/** Stable identifier for one shipment transport execution record. */
export const ShipmentIdSchema = z.ulid();
export type ShipmentId = z.infer<typeof ShipmentIdSchema>;

/** Stable identifier for one shipment composition row. */
export const ShipmentItemIdSchema = z.ulid();
export type ShipmentItemId = z.infer<typeof ShipmentItemIdSchema>;

/** Stable identifier for one append-only tracking event. */
export const TrackingEventIdSchema = z.ulid();
export type TrackingEventId = z.infer<typeof TrackingEventIdSchema>;

/** Stable identifier for one immutable delivery confirmation. */
export const DeliveryConfirmationIdSchema = z.ulid();
export type DeliveryConfirmationId = z.infer<typeof DeliveryConfirmationIdSchema>;

/** Stable identifier for one immutable buyer receipt confirmation. */
export const BuyerReceiptConfirmationIdSchema = z.ulid();
export type BuyerReceiptConfirmationId = z.infer<typeof BuyerReceiptConfirmationIdSchema>;

/** Order referenced by fulfillment. */
export const FulfillmentOrderIdSchema = z.ulid();
export type FulfillmentOrderId = z.infer<typeof FulfillmentOrderIdSchema>;

/** Order line referenced by fulfillment composition. */
export const FulfillmentOrderItemIdSchema = z.ulid();
export type FulfillmentOrderItemId = z.infer<typeof FulfillmentOrderItemIdSchema>;

/** Tenant operational scope for fulfillment and shipment. */
export const FulfillmentTenantIdSchema = z.ulid();
export type FulfillmentTenantId = z.infer<typeof FulfillmentTenantIdSchema>;
