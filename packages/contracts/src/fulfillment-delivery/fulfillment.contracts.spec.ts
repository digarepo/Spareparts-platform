import { describe, expect, it } from 'vitest';
import { ulid } from 'ulid';
import {
  AppendTrackingEventRequestSchema,
  CreateFulfillmentRequestSchema,
  CreateShipmentRequestSchema,
  isValidFulfillmentStatusTransition,
  isValidShipmentStatusTransition,
  TransitionFulfillmentRequestSchema,
} from './index';

describe('fulfillment delivery contracts', () => {
  it('requires ULIDs and rejects duplicate fulfillment order lines', () => {
    const orderItemId = ulid();
    expect(
      CreateFulfillmentRequestSchema.safeParse({
        orderId: ulid(),
        items: [
          { orderItemId, quantity: 1 },
          { orderItemId, quantity: 1 },
        ],
      }).success,
    ).toBe(false);
    expect(
      CreateFulfillmentRequestSchema.safeParse({
        orderId: 'not-a-ulid',
        items: [{ orderItemId, quantity: 1 }],
      }).success,
    ).toBe(false);
  });

  it('enforces explicit fulfillment transitions', () => {
    expect(isValidFulfillmentStatusTransition('created', 'processing')).toBe(true);
    expect(isValidFulfillmentStatusTransition('created', 'completed')).toBe(false);
    expect(TransitionFulfillmentRequestSchema.parse({ status: 'packed' }).status).toBe('packed');
  });

  it('requires bounded shipment composition and explicit carrier identity', () => {
    expect(
      CreateShipmentRequestSchema.safeParse({
        fulfillmentId: ulid(),
        carrier: 'local courier',
        items: [{ fulfillmentItemId: ulid(), quantity: 1 }],
      }).success,
    ).toBe(true);
    expect(
      CreateShipmentRequestSchema.safeParse({
        fulfillmentId: ulid(),
        carrier: '',
        items: [{ fulfillmentItemId: ulid(), quantity: 1 }],
      }).success,
    ).toBe(false);
  });

  it('enforces explicit shipment transitions and append-only tracking input', () => {
    expect(isValidShipmentStatusTransition('in_transit', 'out_for_delivery')).toBe(true);
    expect(isValidShipmentStatusTransition('delivered', 'failed')).toBe(false);
    expect(AppendTrackingEventRequestSchema.parse({ eventType: 'in_transit' }).eventType).toBe(
      'in_transit',
    );
  });
});
