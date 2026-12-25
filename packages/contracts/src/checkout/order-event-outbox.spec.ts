import { describe, expect, it } from 'vitest';

import {
  OrderEventDeadLettersResponseSchema,
  OrderEventDeliveryMetricsResponseSchema,
  OrderEventPayloadSchema,
  OrderEventReplayRequestSchema,
  OrderEventReplayResponseSchema,
  OrderEventReminderStageSchema,
  OrderEventTypeSchema,
} from './order-event-outbox';

describe('order event outbox contracts', () => {
  it('accepts a minimal order-created payload without contact details', () => {
    expect(
      OrderEventPayloadSchema.parse({
        previousStatus: null,
        newStatus: 'pending',
      }),
    ).toEqual({ previousStatus: null, newStatus: 'pending' });
  });

  it('rejects payload fields beyond the minimal transition references', () => {
    expect(() =>
      OrderEventPayloadSchema.parse({
        previousStatus: null,
        newStatus: 'pending',
        customerPhone: '+251911234567',
      }),
    ).toThrow();
  });

  it('defines the stable event types and reminder stages used by delivery identity', () => {
    expect(OrderEventTypeSchema.parse('order_created')).toBe('order_created');
    expect(OrderEventTypeSchema.parse('order_status_changed')).toBe('order_status_changed');
    expect(OrderEventReminderStageSchema.parse('initial')).toBe('initial');
    expect(OrderEventReminderStageSchema.parse('reminder')).toBe('reminder');
    expect(OrderEventReminderStageSchema.parse('escalation')).toBe('escalation');
  });

  it('describes privacy-safe delivery metrics including backlog and inbox latency', () => {
    expect(
      OrderEventDeliveryMetricsResponseSchema.parse({
        backlogDepth: 3,
        oldestDueAgeSeconds: 12,
        deadLetters: 1,
        retries: 4,
        latencyWindowHours: 24,
        eventToInbox: { samples: 20, p95Seconds: 1.4 },
        generatedAt: '2026-12-24T12:00:00.000Z',
      }).eventToInbox.p95Seconds,
    ).toBe(1.4);
  });

  it('describes bounded dead-letter review rows without recipient or diagnostic payloads', () => {
    const row = {
      id: '01JAW0SJ9Z8G5M5T8B0Y6Z4R6N',
      eventId: '01JAW0SJ9Z8G5M5T8B0Y6Z4R6P',
      tenantId: '01JAW0SJ9Z8G5M5T8B0Y6Z4R6Q',
      orderId: '01JAW0SJ9Z8G5M5T8B0Y6Z4R6R',
      channel: 'merchant_inbox',
      reminderStage: 'initial',
      attempts: 5,
      maxAttempts: 5,
      outcome: 'dead_lettered',
      diagnosticRef: '0123456789abcdef01234567',
      providerMessageRef: null,
      deadAt: '2026-12-24T12:00:00.000Z',
    };
    const parsed = OrderEventDeadLettersResponseSchema.parse({
      items: [row],
      hasMore: false,
      nextCursor: null,
    });
    expect(parsed.items[0]).not.toHaveProperty('recipientAccountId');
    expect(parsed.items[0]).not.toHaveProperty('errorMessage');
  });

  it('requires an explicit replay reason and returns an audit reference', () => {
    expect(OrderEventReplayRequestSchema.safeParse({ reason: '' }).success).toBe(false);
    expect(
      OrderEventReplayRequestSchema.parse({ reason: 'operator verified provider recovery' }),
    ).toEqual({
      reason: 'operator verified provider recovery',
    });
    expect(
      OrderEventReplayResponseSchema.parse({
        deliveryId: '01JAW0SJ9Z8G5M5T8B0Y6Z4R6N',
        status: 'pending',
        auditEventId: '01JAW0SJ9Z8G5M5T8B0Y6Z4R6S',
        correlationId: '01JAW0SJ9Z8G5M5T8B0Y6Z4R6T',
      }).status,
    ).toBe('pending');
  });
});
