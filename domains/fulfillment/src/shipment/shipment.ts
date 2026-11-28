import {
  isValidShipmentStatusTransition,
  type ShipmentStatus,
} from '@spareparts/contracts/fulfillment-delivery';

export { isValidShipmentStatusTransition };

/** Fulfilled quantity available for shipment composition. */
export interface ShipmentFulfillmentItemFact {
  id: string;
  quantity: number;
}

/** Existing or requested shipment quantity for one fulfillment item. */
export interface ShipmentQuantityFact {
  fulfillmentItemId: string;
  quantity: number;
}

/**
 * Validates shipment composition against exact fulfilled quantities.
 *
 * @remarks `existingItems` must include quantities already assigned to every
 * shipment for the same fulfillment. This function is the domain boundary
 * that keeps split shipments bounded and explainable.
 *
 * @throws {Error} When an item is unknown, duplicated, non-positive, or total
 * shipment quantity would exceed fulfilled quantity.
 */
export function assertValidShipmentComposition(input: {
  fulfillmentItems: readonly ShipmentFulfillmentItemFact[];
  requestedItems: readonly ShipmentQuantityFact[];
  existingItems?: readonly ShipmentQuantityFact[];
}): void {
  if (input.requestedItems.length === 0) {
    throw new Error('Shipment requires at least one fulfilled item');
  }

  const fulfillmentItems = new Map(input.fulfillmentItems.map((item) => [item.id, item.quantity]));
  const requested = new Map<string, number>();

  for (const item of input.requestedItems) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new Error('Shipment quantity must be a positive integer');
    }
    if (!fulfillmentItems.has(item.fulfillmentItemId)) {
      throw new Error(`Shipment references unknown fulfillment item: ${item.fulfillmentItemId}`);
    }
    if (requested.has(item.fulfillmentItemId)) {
      throw new Error(`Duplicate shipment fulfillment item: ${item.fulfillmentItemId}`);
    }
    requested.set(item.fulfillmentItemId, item.quantity);
  }

  const existing = new Map<string, number>();
  for (const item of input.existingItems ?? []) {
    existing.set(
      item.fulfillmentItemId,
      (existing.get(item.fulfillmentItemId) ?? 0) + item.quantity,
    );
  }

  for (const [fulfillmentItemId, quantity] of requested) {
    const fulfilledQuantity = fulfillmentItems.get(fulfillmentItemId);
    if (fulfilledQuantity === undefined) {
      throw new Error(`Shipment references unknown fulfillment item: ${fulfillmentItemId}`);
    }
    if ((existing.get(fulfillmentItemId) ?? 0) + quantity > fulfilledQuantity) {
      throw new Error('Shipped quantity cannot exceed fulfilled quantity');
    }
  }
}

/** Append-only shipment transition fact emitted by an explicit command. */
export interface ShipmentTransitionEvent {
  fromStatus: ShipmentStatus;
  toStatus: ShipmentStatus;
  occurredAt: Date;
  actorId?: string;
  actorType: 'tenant' | 'system';
  reason?: string;
}

/**
 * Validates an intentional shipment transition and returns its audit fact.
 *
 * @throws {Error} When the transition is outside the closed state machine.
 */
export function createShipmentTransitionEvent(input: {
  fromStatus: ShipmentStatus;
  toStatus: ShipmentStatus;
  actorId?: string;
  actorType?: 'tenant' | 'system';
  reason?: string;
  occurredAt?: Date;
}): ShipmentTransitionEvent {
  if (!isValidShipmentStatusTransition(input.fromStatus, input.toStatus)) {
    throw new Error(`Invalid shipment status transition: ${input.fromStatus} -> ${input.toStatus}`);
  }
  return {
    fromStatus: input.fromStatus,
    toStatus: input.toStatus,
    occurredAt: input.occurredAt ?? new Date(),
    actorId: input.actorId,
    actorType: input.actorType ?? 'tenant',
    reason: input.reason,
  };
}
