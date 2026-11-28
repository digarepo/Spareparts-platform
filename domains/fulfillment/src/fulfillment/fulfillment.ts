import {
  isValidFulfillmentStatusTransition,
  type FulfillmentMethod,
  type FulfillmentStatus,
} from '@spareparts/contracts/fulfillment-delivery';

export { isValidFulfillmentStatusTransition };

/** Order-line fact required for fulfillment composition validation. */
export interface FulfillmentOrderLineFact {
  id: string;
  quantity: number;
}

/** Existing or requested fulfilled quantity for one order line. */
export interface FulfillmentQuantityFact {
  orderItemId: string;
  quantity: number;
}

/**
 * Validates bounded fulfillment composition without depending on a database.
 *
 * @remarks `existingItems` must include quantities already fulfilled across
 * every fulfillment for the same order. Partial fulfillment is valid only
 * while cumulative quantities remain bounded by the immutable order lines.
 *
 * @throws {Error} When an order line is unknown, duplicated, non-positive, or
 * cumulative fulfillment would exceed the ordered quantity.
 */
export function assertValidFulfillmentComposition(input: {
  orderLines: readonly FulfillmentOrderLineFact[];
  requestedItems: readonly FulfillmentQuantityFact[];
  existingItems?: readonly FulfillmentQuantityFact[];
}): void {
  if (input.requestedItems.length === 0) {
    throw new Error('Fulfillment requires at least one order line');
  }

  const lines = new Map(input.orderLines.map((line) => [line.id, line.quantity]));
  const requested = new Map<string, number>();

  for (const item of input.requestedItems) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new Error('Fulfillment quantity must be a positive integer');
    }
    if (!lines.has(item.orderItemId)) {
      throw new Error(`Fulfillment references unknown order line: ${item.orderItemId}`);
    }
    if (requested.has(item.orderItemId)) {
      throw new Error(`Duplicate fulfillment order line: ${item.orderItemId}`);
    }
    requested.set(item.orderItemId, item.quantity);
  }

  const existing = new Map<string, number>();
  for (const item of input.existingItems ?? []) {
    existing.set(item.orderItemId, (existing.get(item.orderItemId) ?? 0) + item.quantity);
  }

  for (const [orderItemId, quantity] of requested) {
    const orderedQuantity = lines.get(orderItemId);
    if (orderedQuantity === undefined) {
      throw new Error(`Fulfillment references unknown order line: ${orderItemId}`);
    }
    const total = (existing.get(orderItemId) ?? 0) + quantity;
    if (total > orderedQuantity) {
      throw new Error('Fulfilled quantity cannot exceed ordered quantity');
    }
  }
}

/** Append-only fulfillment transition fact emitted by an explicit command. */
export interface FulfillmentTransitionEvent {
  fromStatus: FulfillmentStatus;
  toStatus: FulfillmentStatus;
  occurredAt: Date;
  actorId?: string;
  actorType: 'tenant' | 'system';
  reason?: string;
}

/**
 * Validates an intentional fulfillment transition and returns its audit fact.
 *
 * @throws {Error} When the transition is outside the closed state machine.
 */
export function createFulfillmentTransitionEvent(input: {
  fromStatus: FulfillmentStatus;
  toStatus: FulfillmentStatus;
  actorId?: string;
  actorType?: 'tenant' | 'system';
  reason?: string;
  occurredAt?: Date;
  method?: FulfillmentMethod;
}): FulfillmentTransitionEvent {
  if (
    !isValidFulfillmentStatusTransition(
      input.fromStatus,
      input.toStatus,
      input.method ?? 'carrier_delivery',
    )
  ) {
    throw new Error(
      `Invalid fulfillment status transition: ${input.fromStatus} -> ${input.toStatus}`,
    );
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
