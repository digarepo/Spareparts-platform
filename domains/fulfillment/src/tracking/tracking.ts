import type { ShipmentStatus, TrackingEventType } from '@spareparts/contracts/fulfillment-delivery';

/** New append-only tracking fact. Tracking never mutates shipment meaning. */
export interface TrackingEventFact {
  shipmentId: string;
  eventType: TrackingEventType;
  eventTime: Date;
  location?: string;
  description?: string;
  recordedAt: Date;
}

/** Constructs an append-only tracking fact without granting authority. */
export function createTrackingEventFact(input: {
  shipmentId: string;
  eventType: TrackingEventType;
  eventTime?: Date;
  location?: string;
  description?: string;
  recordedAt?: Date;
}): TrackingEventFact {
  return {
    shipmentId: input.shipmentId,
    eventType: input.eventType,
    eventTime: input.eventTime ?? new Date(),
    location: input.location,
    description: input.description,
    recordedAt: input.recordedAt ?? new Date(),
  };
}

/**
 * Validates that delivery confirmation may be recorded.
 *
 * @remarks Confirmation is immutable and closes the transport lifecycle, but
 * it does not mutate shipment state. The explicit shipment state machine must
 * therefore already be in `delivered`; otherwise the operational record and
 * confirmation would contradict each other.
 *
 * @throws {Error} When the shipment is not delivered or confirmation exists.
 */
export function assertDeliveryConfirmationPermitted(input: {
  shipmentStatus: ShipmentStatus;
  confirmationExists: boolean;
}): void {
  if (input.confirmationExists) {
    throw new Error('Delivery confirmation already exists and cannot be overwritten');
  }
  if (input.shipmentStatus !== 'delivered') {
    throw new Error('Shipment must explicitly reach delivered status before confirmation');
  }
}
