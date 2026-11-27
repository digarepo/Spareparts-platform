import { describe, expect, it } from 'vitest';
import { ulid } from 'ulid';
import {
  AppendTrackingEventRequestSchema,
  ConfirmOrderReceiptResponseSchema,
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

  it('separates carrier delivery and in-store pickup transition contracts', () => {
    const parsed = CreateFulfillmentRequestSchema.parse({
      orderId: ulid(),
      method: 'in_store_pickup',
      items: [{ orderItemId: ulid(), quantity: 1 }],
    });
    expect(parsed.method).toBe('in_store_pickup');
    expect(
      isValidFulfillmentStatusTransition('packed', 'ready_for_pickup', 'in_store_pickup'),
    ).toBe(true);
    expect(
      isValidFulfillmentStatusTransition('ready_for_pickup', 'completed', 'in_store_pickup'),
    ).toBe(true);
    expect(
      isValidFulfillmentStatusTransition('packed', 'ready_for_pickup', 'carrier_delivery'),
    ).toBe(false);
    expect(isValidFulfillmentStatusTransition('packed', 'dispatched', 'in_store_pickup')).toBe(
      false,
    );
  });

  it('validates customer-safe buyer receipt confirmation responses', () => {
    expect(
      ConfirmOrderReceiptResponseSchema.safeParse({
        confirmation: {
          id: ulid(),
          orderId: ulid(),
          tenantId: ulid(),
          customerId: 'guest:test-customer',
          confirmedAt: new Date().toISOString(),
        },
        idempotentReplay: false,
        escrowRelease: { status: 'released', escrowId: ulid() },
      }).success,
    ).toBe(true);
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
