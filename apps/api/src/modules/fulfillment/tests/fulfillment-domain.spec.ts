import { describe, expect, it } from 'vitest';
import {
  assertDeliveryConfirmationPermitted,
  assertFulfillmentShipmentConsistency,
  assertValidFulfillmentComposition,
  assertValidShipmentComposition,
  createFulfillmentTransitionEvent,
  createShipmentTransitionEvent,
  createTrackingEventFact,
} from '@spareparts/domains/fulfillment';

describe('fulfillment domain invariants', () => {
  it('accepts bounded partial fulfillment and rejects cumulative over-fulfillment', () => {
    expect(() =>
      assertValidFulfillmentComposition({
        orderLines: [{ id: 'line-1', quantity: 3 }],
        requestedItems: [{ orderItemId: 'line-1', quantity: 2 }],
        existingItems: [{ orderItemId: 'line-1', quantity: 1 }],
      }),
    ).not.toThrow();

    expect(() =>
      assertValidFulfillmentComposition({
        orderLines: [{ id: 'line-1', quantity: 3 }],
        requestedItems: [{ orderItemId: 'line-1', quantity: 2 }],
        existingItems: [{ orderItemId: 'line-1', quantity: 2 }],
      }),
    ).toThrow('Fulfilled quantity cannot exceed ordered quantity');
  });

  it('rejects unknown or duplicated fulfillment lines', () => {
    expect(() =>
      assertValidFulfillmentComposition({
        orderLines: [{ id: 'line-1', quantity: 3 }],
        requestedItems: [{ orderItemId: 'missing', quantity: 1 }],
      }),
    ).toThrow('unknown order line');
  });

  it('validates split shipment composition against fulfilled quantities', () => {
    expect(() =>
      assertValidShipmentComposition({
        fulfillmentItems: [{ id: 'fulfilled-1', quantity: 4 }],
        requestedItems: [{ fulfillmentItemId: 'fulfilled-1', quantity: 2 }],
        existingItems: [{ fulfillmentItemId: 'fulfilled-1', quantity: 2 }],
      }),
    ).not.toThrow();

    expect(() =>
      assertValidShipmentComposition({
        fulfillmentItems: [{ id: 'fulfilled-1', quantity: 4 }],
        requestedItems: [{ fulfillmentItemId: 'fulfilled-1', quantity: 3 }],
        existingItems: [{ fulfillmentItemId: 'fulfilled-1', quantity: 2 }],
      }),
    ).toThrow('Shipped quantity cannot exceed fulfilled quantity');
  });

  it('enforces explicit fulfillment and shipment state machines', () => {
    expect(
      createFulfillmentTransitionEvent({ fromStatus: 'created', toStatus: 'processing' }).toStatus,
    ).toBe('processing');
    expect(() =>
      createFulfillmentTransitionEvent({ fromStatus: 'created', toStatus: 'completed' }),
    ).toThrow('Invalid fulfillment status transition');

    expect(
      createShipmentTransitionEvent({ fromStatus: 'out_for_delivery', toStatus: 'delivered' })
        .toStatus,
    ).toBe('delivered');
    expect(() =>
      createShipmentTransitionEvent({ fromStatus: 'created', toStatus: 'delivered' }),
    ).toThrow('Invalid shipment status transition');
  });

  it('separates carrier delivery and in-store pickup fulfillment transitions', () => {
    expect(
      createFulfillmentTransitionEvent({
        fromStatus: 'packed',
        toStatus: 'ready_for_pickup',
        method: 'in_store_pickup',
      }).toStatus,
    ).toBe('ready_for_pickup');
    expect(
      createFulfillmentTransitionEvent({
        fromStatus: 'ready_for_pickup',
        toStatus: 'completed',
        method: 'in_store_pickup',
      }).toStatus,
    ).toBe('completed');
    expect(() =>
      createFulfillmentTransitionEvent({
        fromStatus: 'packed',
        toStatus: 'ready_for_pickup',
        method: 'carrier_delivery',
      }),
    ).toThrow('Invalid fulfillment status transition');
    expect(() =>
      createFulfillmentTransitionEvent({
        fromStatus: 'packed',
        toStatus: 'dispatched',
        method: 'in_store_pickup',
      }),
    ).toThrow('Invalid fulfillment status transition');
  });

  it('keeps tracking observational and delivery confirmation immutable', () => {
    const fact = createTrackingEventFact({ shipmentId: 'shipment-1', eventType: 'in_transit' });
    expect(fact.eventTime).toBeInstanceOf(Date);
    expect(fact.recordedAt).toBeInstanceOf(Date);

    expect(() =>
      assertDeliveryConfirmationPermitted({
        shipmentStatus: 'delivered',
        confirmationExists: false,
      }),
    ).not.toThrow();
    expect(() =>
      assertDeliveryConfirmationPermitted({
        shipmentStatus: 'in_transit',
        confirmationExists: false,
      }),
    ).toThrow('must explicitly reach delivered');
    expect(() =>
      assertDeliveryConfirmationPermitted({
        shipmentStatus: 'delivered',
        confirmationExists: true,
      }),
    ).toThrow('cannot be overwritten');
  });

  it('detects cross-fulfillment shipment composition inconsistency', () => {
    expect(() =>
      assertFulfillmentShipmentConsistency({
        fulfillments: [
          {
            id: 'fulfillment-1',
            tenantId: 'tenant-1',
            orderId: 'order-1',
            items: [{ id: 'item-1', orderItemId: 'line-1', quantity: 1 }],
          },
        ],
        shipments: [
          {
            id: 'shipment-1',
            tenantId: 'tenant-1',
            fulfillmentId: 'fulfillment-1',
            items: [{ fulfillmentItemId: 'foreign-item', quantity: 1 }],
          },
        ],
      }),
    ).toThrow('references item outside its fulfillment');
  });
});
