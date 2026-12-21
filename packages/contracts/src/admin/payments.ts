import { z } from 'zod';
import {
  PaymentAttemptStatusSchema,
  PaymentProviderSchema,
  PaymentStatusSchema,
} from '../payments/payment-intent';
import { ProviderEventProcessingStatusSchema } from '../payments/provider-webhook';
import { CurrencyCodeSchema } from '../payments/money';

/**
 * Privacy-safe platform payments observability contracts.
 *
 * @remarks
 * These envelopes are deliberately constructed by construction: they contain
 * only aggregate counts/sums or redacted operational references. They have no
 * fields for raw payment-method data, PAN-like values, provider payloads,
 * customer identifiers, tenant identifiers, idempotency keys, request
 * fingerprints, or provider session references.
 */

/** Metrics window choices, kept closed so aggregation stays bounded. */
export const AdminPaymentMetricsWindowSchema = z.enum(['24h', '7d', '30d']);
export type AdminPaymentMetricsWindow = z.infer<typeof AdminPaymentMetricsWindowSchema>;
export const AdminPaymentMetricsQuerySchema = z
  .object({ window: AdminPaymentMetricsWindowSchema.default('7d') })
  .strict();
export type AdminPaymentMetricsQuery = z.infer<typeof AdminPaymentMetricsQuerySchema>;

export const AdminPaymentCountByStatusSchema = z.object({
  status: PaymentStatusSchema,
  count: z.number().int().nonnegative().safe(),
});
export const AdminPaymentCountByProviderSchema = z.object({
  provider: PaymentProviderSchema,
  count: z.number().int().nonnegative().safe(),
});
export const AdminPaymentEventCountByStatusSchema = z.object({
  status: ProviderEventProcessingStatusSchema,
  count: z.number().int().nonnegative().safe(),
});

/** Succeeded volume per currency; amount is a decimal string in major units. */
export const AdminPaymentSucceededVolumeSchema = z.object({
  currency: CurrencyCodeSchema,
  count: z.number().int().nonnegative().safe(),
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/),
});

/** Tier A: aggregate metrics only. No event rows, no identifiers. */
export const AdminPaymentMetricsResponseSchema = z.object({
  generatedAt: z.iso.datetime(),
  window: AdminPaymentMetricsWindowSchema,
  payments: z.object({
    total: z.number().int().nonnegative().safe(),
    byStatus: z.array(AdminPaymentCountByStatusSchema).max(9),
    byProvider: z.array(AdminPaymentCountByProviderSchema).max(50),
  }),
  succeededByCurrency: z.array(AdminPaymentSucceededVolumeSchema).max(20),
  providerEvents: z.object({
    total: z.number().int().nonnegative().safe(),
    byProcessingStatus: z.array(AdminPaymentEventCountByStatusSchema).max(3),
  }),
});
export type AdminPaymentMetricsResponse = z.infer<typeof AdminPaymentMetricsResponseSchema>;

export const AdminPaymentEventsQuerySchema = z
  .object({ cursor: z.string().ulid().optional() })
  .strict();

/**
 * Tier B list item. References are internal ULIDs only; provider-side
 * identifiers are never exposed at this tier.
 */
export const AdminPaymentEventListItemSchema = z.object({
  id: z.string().ulid(),
  provider: PaymentProviderSchema,
  eventType: z.string().min(1).max(100),
  occurredAt: z.iso.datetime(),
  receivedAt: z.iso.datetime(),
  processingStatus: ProviderEventProcessingStatusSchema,
  paymentReference: z.string().ulid().nullable(),
  attemptReference: z.string().ulid().nullable(),
});
export type AdminPaymentEventListItem = z.infer<typeof AdminPaymentEventListItemSchema>;

export const AdminPaymentEventsResponseSchema = z.object({
  events: z.array(AdminPaymentEventListItemSchema).max(20),
  hasMore: z.boolean(),
  nextCursor: z.string().ulid().nullable(),
});
export type AdminPaymentEventsResponse = z.infer<typeof AdminPaymentEventsResponseSchema>;

/**
 * Tier C attempt summary. Provider-side references appear only as truncated
 * SHA-256 digests so support can correlate without reading raw artifacts.
 */
export const AdminPaymentAttemptSummarySchema = z.object({
  reference: z.string().ulid(),
  status: PaymentAttemptStatusSchema,
  failureReason: z.string().max(200).nullable(),
  providerIntentDigest: z
    .string()
    .regex(/^[a-f0-9]{16}$/)
    .nullable(),
  providerPaymentDigest: z
    .string()
    .regex(/^[a-f0-9]{16}$/)
    .nullable(),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
});

/** Tier C payment summary. Amount is a decimal string in major units. */
export const AdminPaymentSummarySchema = z.object({
  reference: z.string().ulid(),
  orderReference: z.string().ulid(),
  status: PaymentStatusSchema,
  provider: PaymentProviderSchema,
  currency: CurrencyCodeSchema,
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  attempts: z.array(AdminPaymentAttemptSummarySchema).max(10),
});

export const AdminPaymentEventDetailSchema = AdminPaymentEventListItemSchema.extend({
  providerEventDigest: z.string().regex(/^[a-f0-9]{16}$/),
  sessionReference: z.string().ulid().nullable(),
  processingError: z.string().max(240).nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const AdminPaymentEventDetailResponseSchema = z.object({
  event: AdminPaymentEventDetailSchema,
  payment: AdminPaymentSummarySchema.nullable(),
});
export type AdminPaymentEventDetailResponse = z.infer<typeof AdminPaymentEventDetailResponseSchema>;

export const AdminOrderCollectionsQuerySchema = z
  .object({ cursor: z.string().ulid().optional() })
  .strict();

/**
 * Cash-on-delivery collection observability. Amounts are decimal strings in
 * major units. No customer, tenant, or recorder identifiers are projected;
 * internal ULID references only.
 */
export const AdminOrderCollectionListItemSchema = z.object({
  id: z.string().ulid(),
  orderReference: z.string().ulid(),
  status: z.enum(['recorded', 'reversed']),
  currency: CurrencyCodeSchema,
  expectedAmount: z.string().regex(/^\d+(\.\d{1,2})?$/),
  collectedAmount: z.string().regex(/^\d+(\.\d{1,2})?$/),
  collectedAt: z.iso.datetime(),
  receiptReference: z.string().max(120).nullable(),
  recordedAt: z.iso.datetime(),
  reversedAt: z.iso.datetime().nullable(),
  reversalReason: z.string().max(240).nullable(),
});
export type AdminOrderCollectionListItem = z.infer<typeof AdminOrderCollectionListItemSchema>;

export const AdminOrderCollectionsResponseSchema = z.object({
  collections: z.array(AdminOrderCollectionListItemSchema).max(20),
  hasMore: z.boolean(),
  nextCursor: z.string().ulid().nullable(),
});
export type AdminOrderCollectionsResponse = z.infer<typeof AdminOrderCollectionsResponseSchema>;
