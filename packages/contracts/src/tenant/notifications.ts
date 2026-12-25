import { z } from 'zod';

import { OrderStatusCodeSchema } from '../checkout/value-objects';

/**
 * Merchant notification center, push subscription, preference, and operating
 * hours contracts.
 *
 * @remarks
 * Recipient-scoped personal data surfaces. Push endpoint URLs and
 * subscription encryption keys are device credentials: they appear only in
 * the enrollment request, never in any response. Lock-screen payload content
 * is fixed and minimal by construction; these contracts carry no buyer
 * contact details, item data, or amounts.
 */

export const NotificationReminderStageSchema = z.enum(['initial', 'reminder', 'escalation']);
export type NotificationReminderStage = z.infer<typeof NotificationReminderStageSchema>;

/** One inbox history row as rendered to its recipient. */
export const MerchantNotificationItemSchema = z
  .object({
    id: z.string().ulid(),
    kind: z.literal('order_action_required'),
    title: z.string().min(1).max(200),
    body: z.string().max(1000),
    reminderStage: NotificationReminderStageSchema,
    orderId: z.string().ulid(),
    /** Live order status joined at read time so stale alerts render truth. */
    orderStatus: OrderStatusCodeSchema.nullable(),
    /** Same-origin relative deep link into the order workspace. */
    deepLink: z.string().regex(/^\/orders\/[0-9A-HJKMNP-TV-Z]{26}$/),
    readAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
  })
  .strict();
export type MerchantNotificationItem = z.infer<typeof MerchantNotificationItemSchema>;

export const MerchantNotificationListQuerySchema = z
  .object({
    cursor: z.string().ulid().optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict();
export type MerchantNotificationListQuery = z.infer<typeof MerchantNotificationListQuerySchema>;

export const MerchantNotificationListResponseSchema = z
  .object({
    items: z.array(MerchantNotificationItemSchema).max(50),
    nextCursor: z.string().ulid().nullable(),
    unreadCount: z.number().int().min(0),
  })
  .strict();
export type MerchantNotificationListResponse = z.infer<
  typeof MerchantNotificationListResponseSchema
>;

export const MerchantUnreadCountResponseSchema = z
  .object({ unreadCount: z.number().int().min(0) })
  .strict();
export type MerchantUnreadCountResponse = z.infer<typeof MerchantUnreadCountResponseSchema>;

export const MerchantNotificationReadResponseSchema = z
  .object({ id: z.string().ulid(), readAt: z.string().datetime() })
  .strict();
export type MerchantNotificationReadResponse = z.infer<
  typeof MerchantNotificationReadResponseSchema
>;

export const MerchantNotificationReadAllResponseSchema = z
  .object({ markedRead: z.number().int().min(0) })
  .strict();
export type MerchantNotificationReadAllResponse = z.infer<
  typeof MerchantNotificationReadAllResponseSchema
>;

/** Per-account notification preference state. */
export const MerchantNotificationPreferencesSchema = z
  .object({
    pushEnabled: z.boolean(),
    remindersEnabled: z.boolean(),
    escalationEnabled: z.boolean(),
    smsFallbackEnabled: z.boolean(),
    /** E.164 recipient-provided staff contact for the opt-in SMS fallback. */
    smsPhone: z
      .string()
      .regex(/^\+[1-9][0-9]{6,14}$/)
      .nullable(),
    marketingEnabled: z.boolean(),
    updatedAt: z.string().datetime(),
  })
  .strict();
export type MerchantNotificationPreferences = z.infer<typeof MerchantNotificationPreferencesSchema>;

export const UpdateMerchantNotificationPreferencesRequestSchema = z
  .object({
    pushEnabled: z.boolean().optional(),
    remindersEnabled: z.boolean().optional(),
    escalationEnabled: z.boolean().optional(),
    smsFallbackEnabled: z.boolean().optional(),
    smsPhone: z
      .string()
      .regex(/^\+[1-9][0-9]{6,14}$/)
      .nullable()
      .optional(),
    marketingEnabled: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), {
    message: 'At least one preference field is required',
  })
  .refine((value) => value.smsFallbackEnabled !== true || value.smsPhone !== null, {
    message: 'SMS fallback requires a phone number',
  });
export type UpdateMerchantNotificationPreferencesRequest = z.infer<
  typeof UpdateMerchantNotificationPreferencesRequestSchema
>;

/** Device row as rendered to its owner. Credentials are never returned. */
export const MerchantPushSubscriptionSchema = z
  .object({
    id: z.string().ulid(),
    deviceLabel: z.string().max(120).nullable(),
    userAgent: z.string().max(300).nullable(),
    disabledAt: z.string().datetime().nullable(),
    disableReason: z.string().max(120).nullable(),
    expirationTime: z.string().datetime().nullable(),
    lastUsedAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
  })
  .strict();
export type MerchantPushSubscription = z.infer<typeof MerchantPushSubscriptionSchema>;

export const MerchantPushSubscriptionListResponseSchema = z
  .object({ items: z.array(MerchantPushSubscriptionSchema).max(100) })
  .strict();
export type MerchantPushSubscriptionListResponse = z.infer<
  typeof MerchantPushSubscriptionListResponseSchema
>;

export const EnrollPushSubscriptionRequestSchema = z
  .object({
    endpoint: z.string().url().startsWith('https://').max(2000),
    keys: z
      .object({
        p256dh: z.string().min(16).max(512),
        auth: z.string().min(8).max(512),
      })
      .strict(),
    deviceLabel: z.string().trim().min(1).max(120).optional(),
    expirationTime: z.string().datetime().nullable().optional(),
  })
  .strict();
export type EnrollPushSubscriptionRequest = z.infer<typeof EnrollPushSubscriptionRequestSchema>;

export const EnrollPushSubscriptionResponseSchema = z.object({ id: z.string().ulid() }).strict();
export type EnrollPushSubscriptionResponse = z.infer<typeof EnrollPushSubscriptionResponseSchema>;

export const PushVapidKeyResponseSchema = z
  .object({
    /** Empty when the deployment has no push keys configured. */
    publicKey: z.string().max(200),
    enabled: z.boolean(),
  })
  .strict();
export type PushVapidKeyResponse = z.infer<typeof PushVapidKeyResponseSchema>;

/** One ISO weekday operating window in minutes since Africa/Addis_Ababa midnight. */
export const TenantOperatingHoursDaySchema = z
  .object({
    weekday: z.number().int().min(1).max(7),
    closed: z.boolean(),
    openMinute: z.number().int().min(0).max(1439).nullable(),
    closeMinute: z.number().int().min(1).max(1440).nullable(),
  })
  .strict()
  .refine(
    (day) =>
      day.closed ||
      (day.openMinute !== null && day.closeMinute !== null && day.openMinute < day.closeMinute),
    { message: 'Open days require openMinute before closeMinute' },
  );
export type TenantOperatingHoursDay = z.infer<typeof TenantOperatingHoursDaySchema>;

export const TenantOperatingHoursResponseSchema = z
  .object({
    timezone: z.literal('Africa/Addis_Ababa'),
    days: z.array(TenantOperatingHoursDaySchema).max(7),
  })
  .strict();
export type TenantOperatingHoursResponse = z.infer<typeof TenantOperatingHoursResponseSchema>;

export const ReplaceTenantOperatingHoursRequestSchema = z
  .object({
    /** Exactly seven rows, one per ISO weekday; the week is replaced atomically. */
    days: z
      .array(TenantOperatingHoursDaySchema)
      .length(7)
      .refine((days) => new Set(days.map((day) => day.weekday)).size === 7, {
        message: 'Each weekday 1-7 must appear exactly once',
      }),
  })
  .strict();
export type ReplaceTenantOperatingHoursRequest = z.infer<
  typeof ReplaceTenantOperatingHoursRequestSchema
>;
