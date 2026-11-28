import { z } from 'zod';
import {
  PaymentAttemptIdSchema,
  PaymentIdSchema,
  PaymentProviderEventIdSchema,
  PaymentSessionIdSchema,
} from './identifiers';
import { PaymentProviderSchema } from './payment-intent';

/**
 * Provider webhook and append-only event contracts.
 *
 * @remarks The envelope is provider-agnostic. Signature material remains in
 * transport headers and is never trusted as payload data. Raw payloads are
 * retained only in the internal provider-event inbox and are not exposed to
 * customers.
 */

/** Provider webhook envelope after transport-level signature verification. */
export const PaymentProviderWebhookSchema = z.object({
  provider: PaymentProviderSchema,
  providerEventId: z.string().min(1).max(255),
  eventType: z.string().min(1).max(128),
  occurredAt: z.iso.datetime(),
  paymentId: PaymentIdSchema.optional(),
  paymentAttemptId: PaymentAttemptIdSchema.optional(),
  paymentSessionId: PaymentSessionIdSchema.optional(),
  providerReference: z.string().min(1).max(255).optional(),
  payload: z.unknown(),
});
export type PaymentProviderWebhook = z.infer<typeof PaymentProviderWebhookSchema>;

/** Internal append-only provider event processing states. */
export const ProviderEventProcessingStatusSchema = z.enum(['received', 'processed', 'failed']);
export type ProviderEventProcessingStatus = z.infer<typeof ProviderEventProcessingStatusSchema>;

/** Internal provider inbox row used for replay safety and audit. */
export const PaymentProviderEventSchema = z.object({
  id: PaymentProviderEventIdSchema,
  provider: PaymentProviderSchema,
  providerEventId: z.string().min(1).max(255),
  eventType: z.string().min(1).max(128),
  occurredAt: z.iso.datetime(),
  receivedAt: z.iso.datetime(),
  paymentId: PaymentIdSchema.optional(),
  paymentAttemptId: PaymentAttemptIdSchema.optional(),
  paymentSessionId: PaymentSessionIdSchema.optional(),
  processingStatus: ProviderEventProcessingStatusSchema,
  processingError: z.string().optional(),
});
export type PaymentProviderEvent = z.infer<typeof PaymentProviderEventSchema>;

/** Result of accepting a webhook into the provider-event inbox. */
export const PaymentWebhookAcceptedSchema = z.object({
  accepted: z.boolean(),
  duplicate: z.boolean(),
  providerEventId: z.string().min(1),
});
export type PaymentWebhookAccepted = z.infer<typeof PaymentWebhookAcceptedSchema>;
