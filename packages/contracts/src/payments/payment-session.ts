import { z } from 'zod';
import {
  PaymentCustomerIdSchema,
  PaymentIdempotencyKeySchema,
  PaymentMethodSchema,
  PaymentOrderIdSchema,
  PaymentProviderSchema,
  PaymentSessionIdSchema,
  PaymentSplitIdSchema,
  PaymentStatusSchema,
  PaymentTenantIdSchema,
  ProviderReferenceSchema,
} from './index';
import { MoneyMinorSchema } from './money';
import { PaymentClientActionSchema } from './payment-intent';

/**
 * Customer-facing payment-session contracts.
 *
 * @remarks A session coordinates one provider-facing payment action across one
 * or more order obligations. It never collapses tenant ownership: every split
 * remains attached to exactly one order and exactly one tenant obligation.
 * The current order persistence model creates one order per seller tenant, so
 * a multi-tenant checkout is represented by multiple order identifiers.
 */

/** Immutable per-tenant obligation split within one payment session. */
export const PaymentSplitSchema = z.object({
  id: PaymentSplitIdSchema,
  paymentSessionId: PaymentSessionIdSchema,
  orderId: PaymentOrderIdSchema,
  tenantId: PaymentTenantIdSchema,
  amount: MoneyMinorSchema,
  createdAt: z.iso.datetime(),
});
export type PaymentSplit = z.infer<typeof PaymentSplitSchema>;

/** Customer request to start one provider-facing payment session. */
export const CreatePaymentSessionRequestSchema = z
  .object({
    orderIds: z.array(PaymentOrderIdSchema).min(1).max(50),
    method: PaymentMethodSchema,
    provider: PaymentProviderSchema.optional(),
    idempotencyKey: PaymentIdempotencyKeySchema.optional(),
    returnUrl: z.url().optional(),
    cancelUrl: z.url().optional(),
  })
  .refine((value) => new Set(value.orderIds).size === value.orderIds.length, {
    message: 'orderIds must not contain duplicates',
    path: ['orderIds'],
  });
export type CreatePaymentSessionRequest = z.infer<typeof CreatePaymentSessionRequestSchema>;

/** Customer-safe payment session view. Raw provider payloads are excluded. */
export const PaymentSessionViewSchema = z.object({
  id: PaymentSessionIdSchema,
  customerId: PaymentCustomerIdSchema,
  status: PaymentStatusSchema,
  provider: PaymentProviderSchema,
  method: PaymentMethodSchema.optional(),
  totalAmount: MoneyMinorSchema,
  orderIds: z.array(PaymentOrderIdSchema).min(1),
  splits: z.array(PaymentSplitSchema).min(1),
  providerReference: ProviderReferenceSchema.optional(),
  clientAction: PaymentClientActionSchema.optional(),
  failureReason: z.string().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type PaymentSessionView = z.infer<typeof PaymentSessionViewSchema>;

/** Response returned when a payment session is created or replayed. */
export const CreatePaymentSessionResponseSchema = z.object({
  paymentSessionId: PaymentSessionIdSchema,
  status: PaymentStatusSchema,
  provider: PaymentProviderSchema,
  method: PaymentMethodSchema.optional(),
  totalAmount: MoneyMinorSchema,
  splits: z.array(PaymentSplitSchema).min(1),
  providerReference: ProviderReferenceSchema.optional(),
  clientAction: PaymentClientActionSchema,
  idempotentReplay: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type CreatePaymentSessionResponse = z.infer<typeof CreatePaymentSessionResponseSchema>;

/** Payment session collection for customer recovery surfaces. */
export const PaymentSessionListViewSchema = z.object({
  sessions: z.array(PaymentSessionViewSchema),
});
export type PaymentSessionListView = z.infer<typeof PaymentSessionListViewSchema>;
