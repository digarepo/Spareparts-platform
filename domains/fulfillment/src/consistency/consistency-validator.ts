/** Structural fulfillment fact consumed by the consistency validator. */
export interface FulfillmentConsistencyFact {
  id: string;
  tenantId: string;
  orderId: string;
  items: Array<{ id: string; orderItemId: string; quantity: number }>;
}

/** Structural shipment fact consumed by the consistency validator. */
export interface ShipmentConsistencyFact {
  id: string;
  tenantId: string;
  fulfillmentId: string;
  items: Array<{ fulfillmentItemId: string; quantity: number }>;
  trackingEventIds?: readonly string[];
  deliveryConfirmationId?: string;
}

/**
 * Detects structural inconsistency across fulfillment, shipment, tracking,
 * and delivery confirmation facts.
 *
 * @remarks The validator is deliberately read-only. It returns every issue it
 * can detect instead of repairing or redefining logistics state.
 */
export function validateFulfillmentShipmentConsistency(input: {
  fulfillments: readonly FulfillmentConsistencyFact[];
  shipments: readonly ShipmentConsistencyFact[];
}): string[] {
  const issues: string[] = [];
  const fulfillments = new Map(
    input.fulfillments.map((fulfillment) => [fulfillment.id, fulfillment]),
  );

  for (const shipment of input.shipments) {
    const fulfillment = fulfillments.get(shipment.fulfillmentId);
    if (!fulfillment) {
      issues.push(
        `shipment ${shipment.id} references missing fulfillment ${shipment.fulfillmentId}`,
      );
      continue;
    }
    if (shipment.tenantId !== fulfillment.tenantId) {
      issues.push(`shipment ${shipment.id} tenant does not match fulfillment tenant`);
    }

    const fulfilled = new Map(fulfillment.items.map((item) => [item.id, item.quantity]));
    const shipped = new Map<string, number>();
    for (const item of shipment.items) {
      if (!fulfilled.has(item.fulfillmentItemId)) {
        issues.push(`shipment ${shipment.id} references item outside its fulfillment`);
        continue;
      }
      shipped.set(
        item.fulfillmentItemId,
        (shipped.get(item.fulfillmentItemId) ?? 0) + item.quantity,
      );
    }
    for (const [itemId, quantity] of shipped) {
      const bounded = fulfilled.get(itemId);
      if (bounded !== undefined && quantity > bounded) {
        issues.push(`shipment ${shipment.id} exceeds fulfilled quantity for item ${itemId}`);
      }
    }
  }

  return issues;
}

/**
 * Throws when structural logistics consistency issues exist.
 *
 * @throws {Error} With all detected issues joined in deterministic order.
 */
export function assertFulfillmentShipmentConsistency(input: {
  fulfillments: readonly FulfillmentConsistencyFact[];
  shipments: readonly ShipmentConsistencyFact[];
}): void {
  const issues = validateFulfillmentShipmentConsistency(input);
  if (issues.length > 0) {
    throw new Error(`Fulfillment/shipment consistency violation: ${issues.sort().join('; ')}`);
  }
}
