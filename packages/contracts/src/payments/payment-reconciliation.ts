import { z } from 'zod';
import {
  PaymentIdSchema,
  PaymentOrderIdSchema,
  PaymentSessionIdSchema,
  ProviderReferenceSchema,
} from './identifiers';
import { PaymentProviderSchema, PaymentStatusSchema } from './payment-intent';

/**
 * Operator-triggered payment reconciliation contracts.
 *
 * @remarks Reconciliation uses authenticated server-side provider evidence.
 * It never treats elapsed time, customer browser return, or webhook absence as
 * proof of financial outcome.
 */

/** Optional bounds for one synchronous reconciliation run. */
export const PaymentReconciliationRunRequestSchema = z.object({
  olderThanMinutes: z
    .number()
    .int()
    .min(0)
    .max(24 * 60)
    .optional(),
  limit: z.number().int().min(1).max(100).optional(),
  provider: PaymentProviderSchema.optional(),
});
export type PaymentReconciliationRunRequest = z.infer<typeof PaymentReconciliationRunRequestSchema>;

/** Machine-readable outcome for one reconciliation target. */
export const PaymentReconciliationOutcomeSchema = z.enum([
  'reconciled',
  'pending',
  'mismatched',
  'skipped',
  'duplicate',
  'error',
]);
export type PaymentReconciliationOutcome = z.infer<typeof PaymentReconciliationOutcomeSchema>;

/** Operator-safe reconciliation detail. Raw provider payloads are excluded. */
export const PaymentReconciliationItemSchema = z.object({
  targetType: z.enum([
    'payment',
    'payment_session',
    'provider_event',
    'coverage_projection',
    'escrow_resolution',
  ]),
  paymentId: PaymentIdSchema.optional(),
  paymentSessionId: PaymentSessionIdSchema.optional(),
  provider: PaymentProviderSchema.optional(),
  providerReference: ProviderReferenceSchema.optional(),
  providerEventId: z.string().min(1).max(255).optional(),
  orderId: PaymentOrderIdSchema.optional(),
  outcome: PaymentReconciliationOutcomeSchema,
  paymentStatus: PaymentStatusSchema.optional(),
  message: z.string().max(500).optional(),
});
export type PaymentReconciliationItem = z.infer<typeof PaymentReconciliationItemSchema>;

/** Summary and operator-safe details for one completed reconciliation run. */
export const PaymentReconciliationRunResponseSchema = z.object({
  scanned: z.number().int().min(0),
  reconciled: z.number().int().min(0),
  pending: z.number().int().min(0),
  mismatched: z.number().int().min(0),
  skipped: z.number().int().min(0),
  duplicates: z.number().int().min(0),
  errors: z.number().int().min(0),
  items: z.array(PaymentReconciliationItemSchema),
  startedAt: z.iso.datetime(),
  completedAt: z.iso.datetime(),
});
export type PaymentReconciliationRunResponse = z.infer<
  typeof PaymentReconciliationRunResponseSchema
>;
