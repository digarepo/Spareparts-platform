/**
 * Provider-neutral carrier integration boundary.
 *
 * @remarks Manual carrier shipments are already valid without an adapter. Real
 * carrier integrations implement this port behind server-controlled registry
 * configuration; tenant requests never provide carrier credentials, URLs, or
 * webhook secrets. Carrier references remain opaque and internal logistics ids
 * remain authoritative.
 */
export interface CarrierAdapterCapabilities {
  shipmentCreation: boolean;
  trackingWebhook: boolean;
  trackingPolling: boolean;
  cancellation: boolean;
  proofOfDelivery: boolean;
}

/** Adapter-owned shipment creation command derived from validated internal facts. */
export interface CarrierShipmentCreationCommand {
  shipmentId: string;
  tenantId: string;
  carrier: string;
  trackingNumber?: string;
  shippingService?: string;
  packageCount: number;
}

/** Adapter-returned carrier handle. It never mutates internal shipment truth directly. */
export interface CarrierShipmentHandle {
  carrier: string;
  carrierShipmentReference?: string;
  trackingNumber?: string;
  labelUrl?: string;
  rawEvidence?: Record<string, unknown>;
}

/** Normalized carrier tracking evidence for ingestion through existing append-only endpoints. */
export interface NormalizedCarrierTrackingEvent {
  carrierEventId: string;
  eventType:
    | 'shipment_accepted'
    | 'arrived_at_facility'
    | 'departed_facility'
    | 'in_transit'
    | 'out_for_delivery'
    | 'delivered'
    | 'exception'
    | 'correction';
  eventTime: Date;
  location?: string;
  description?: string;
  carrierShipmentReference?: string;
  trackingNumber?: string;
}

/** Future carrier adapters implement this narrow port. */
export interface CarrierAdapterPort {
  readonly name: string;
  readonly capabilities: CarrierAdapterCapabilities;
  createShipment?(command: CarrierShipmentCreationCommand): Promise<CarrierShipmentHandle>;
  verifyWebhookSignature?(
    payload: unknown,
    signature: string | undefined,
    rawBody?: Uint8Array,
  ): boolean;
  normalizeTrackingEvent?(payload: unknown): NormalizedCarrierTrackingEvent;
}
