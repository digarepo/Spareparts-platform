import { z } from 'zod';

import { OrderStatusCodeSchema } from './value-objects';

export const ORDER_EVENT_SCHEMA_VERSION = 1;

export const OrderEventTypeSchema = z.enum(['order_created', 'order_status_changed']);
export type OrderEventType = z.infer<typeof OrderEventTypeSchema>;

export const OrderEventPayloadSchema = z
  .object({
    previousStatus: OrderStatusCodeSchema.nullable(),
    newStatus: OrderStatusCodeSchema,
  })
  .strict();
export type OrderEventPayload = z.infer<typeof OrderEventPayloadSchema>;

export const OrderEventReminderStageSchema = z.enum(['initial', 'reminder', 'escalation']);
export type OrderEventReminderStage = z.infer<typeof OrderEventReminderStageSchema>;

export const OrderEventDeliveryChannelSchema = z.enum(['merchant_inbox', 'web_push', 'sms']);
export type OrderEventDeliveryChannel = z.infer<typeof OrderEventDeliveryChannelSchema>;

export const OrderEventDeliveryMetricsResponseSchema = z
  .object({
    backlogDepth: z.number().int().min(0),
    oldestDueAgeSeconds: z.number().min(0),
    deadLetters: z.number().int().min(0),
    retries: z.number().int().min(0),
    latencyWindowHours: z.number().int().positive().max(168),
    eventToInbox: z
      .object({
        samples: z.number().int().min(0),
        p95Seconds: z.number().min(0).nullable(),
      })
      .strict(),
    generatedAt: z.string().datetime(),
  })
  .strict();
export type OrderEventDeliveryMetricsResponse = z.infer<
  typeof OrderEventDeliveryMetricsResponseSchema
>;

export const OrderEventDeadLettersQuerySchema = z
  .object({ cursor: z.string().ulid().optional() })
  .strict();
export type OrderEventDeadLettersQuery = z.infer<typeof OrderEventDeadLettersQuerySchema>;

export const OrderEventDeadLetterListItemSchema = z
  .object({
    id: z.string().ulid(),
    eventId: z.string().ulid(),
    tenantId: z.string().ulid(),
    orderId: z.string().ulid(),
    channel: OrderEventDeliveryChannelSchema,
    reminderStage: OrderEventReminderStageSchema,
    attempts: z.number().int().min(0),
    maxAttempts: z.number().int().min(1),
    outcome: z.string().min(1).max(100),
    diagnosticRef: z
      .string()
      .regex(/^[a-f0-9]{24}$/)
      .nullable(),
    providerMessageRef: z.string().min(1).max(200).nullable(),
    deadAt: z.string().datetime(),
  })
  .strict();
export type OrderEventDeadLetterListItem = z.infer<typeof OrderEventDeadLetterListItemSchema>;

export const OrderEventDeadLettersResponseSchema = z
  .object({
    items: z.array(OrderEventDeadLetterListItemSchema).max(20),
    hasMore: z.boolean(),
    nextCursor: z.string().ulid().nullable(),
  })
  .strict();
export type OrderEventDeadLettersResponse = z.infer<typeof OrderEventDeadLettersResponseSchema>;

export const OrderEventReplayRequestSchema = z
  .object({ reason: z.string().trim().min(8).max(500) })
  .strict();
export type OrderEventReplayRequest = z.infer<typeof OrderEventReplayRequestSchema>;

export const OrderEventReplayResponseSchema = z
  .object({
    deliveryId: z.string().ulid(),
    status: z.literal('pending'),
    auditEventId: z.string().ulid(),
    correlationId: z.string().min(1).max(100),
  })
  .strict();
export type OrderEventReplayResponse = z.infer<typeof OrderEventReplayResponseSchema>;
