import { z } from 'zod';

/**
 * Storefront-safe payment wire views.
 *
 * @remarks These schemas intentionally exclude raw provider payloads and
 * payment-method details. `clientAction` is an opaque customer next action
 * only; it is never interpreted as order truth.
 */

export const PaymentMethodViewSchema = z.enum(['mobile_money', 'card', 'bank_transfer']);
export type PaymentMethodView = z.infer<typeof PaymentMethodViewSchema>;

/** Online payment methods enabled by the configured provider; empty when disabled. */
export const PaymentMethodsViewSchema = z.object({
  methods: z.array(PaymentMethodViewSchema),
});
export type PaymentMethodsView = z.infer<typeof PaymentMethodsViewSchema>;

export const PaymentStatusViewSchema = z.enum([
  'pending',
  'processing',
  'authorized',
  'held',
  'succeeded',
  'failed',
  'cancelled',
  'expired',
  'refunded',
]);
export type PaymentStatusView = z.infer<typeof PaymentStatusViewSchema>;

export const PaymentAttemptStatusViewSchema = z.enum([
  'initiated',
  'redirected',
  'processing',
  'completed',
  'failed',
  'timeout',
]);
export type PaymentAttemptStatusView = z.infer<typeof PaymentAttemptStatusViewSchema>;

export const PaymentClientActionViewSchema = z.object({
  type: z.enum(['none', 'redirect', 'instructions']),
  url: z.url().optional(),
  token: z.string().min(1).optional(),
  instructions: z.string().min(1).optional(),
});
export type PaymentClientActionView = z.infer<typeof PaymentClientActionViewSchema>;

export const PaymentAttemptViewSchema = z.object({
  id: z.string().min(1),
  paymentId: z.string().min(1),
  status: PaymentAttemptStatusViewSchema,
  providerReference: z.string().optional(),
  failureReason: z.string().optional(),
  clientAction: PaymentClientActionViewSchema.optional(),
  createdAt: z.string(),
  completedAt: z.string().optional(),
});
export type PaymentAttemptView = z.infer<typeof PaymentAttemptViewSchema>;

export const PaymentViewSchema = z.object({
  id: z.string().min(1),
  orderId: z.string().min(1),
  tenantId: z.string().min(1),
  customerId: z.string().min(1),
  status: PaymentStatusViewSchema,
  provider: z.string().min(1),
  method: PaymentMethodViewSchema.optional(),
  amount: z.object({
    amountMinor: z.number().int().positive().safe(),
    currency: z.string().regex(/^[A-Z]{3}$/),
  }),
  attempts: z.array(PaymentAttemptViewSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PaymentView = z.infer<typeof PaymentViewSchema>;

export const PaymentListViewSchema = z.object({
  payments: z.array(PaymentViewSchema),
});
export type PaymentListView = z.infer<typeof PaymentListViewSchema>;

export const CreatePaymentIntentResponseViewSchema = z.object({
  paymentId: z.string().min(1),
  paymentAttemptId: z.string().min(1),
  status: PaymentStatusViewSchema,
  attemptStatus: PaymentAttemptStatusViewSchema,
  provider: z.string().min(1),
  amount: z.object({
    amountMinor: z.number().int().positive().safe(),
    currency: z.string().regex(/^[A-Z]{3}$/),
  }),
  providerReference: z.string().optional(),
  clientAction: PaymentClientActionViewSchema,
  idempotentReplay: z.boolean(),
  createdAt: z.string(),
});
export type CreatePaymentIntentResponseView = z.infer<typeof CreatePaymentIntentResponseViewSchema>;

export const PaymentSplitViewSchema = z.object({
  id: z.string().min(1),
  paymentSessionId: z.string().min(1),
  orderId: z.string().min(1),
  tenantId: z.string().min(1),
  amount: z.object({
    amountMinor: z.number().int().positive().safe(),
    currency: z.string().regex(/^[A-Z]{3}$/),
  }),
  createdAt: z.string(),
});
export type PaymentSplitView = z.infer<typeof PaymentSplitViewSchema>;

export const PaymentSessionViewSchema = z.object({
  id: z.string().min(1),
  customerId: z.string().min(1),
  status: PaymentStatusViewSchema,
  provider: z.string().min(1),
  method: PaymentMethodViewSchema.optional(),
  totalAmount: z.object({
    amountMinor: z.number().int().positive().safe(),
    currency: z.string().regex(/^[A-Z]{3}$/),
  }),
  orderIds: z.array(z.string().min(1)).min(1),
  splits: z.array(PaymentSplitViewSchema).min(1),
  providerReference: z.string().optional(),
  clientAction: PaymentClientActionViewSchema.optional(),
  failureReason: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PaymentSessionView = z.infer<typeof PaymentSessionViewSchema>;

export const PaymentSessionListViewSchema = z.object({
  sessions: z.array(PaymentSessionViewSchema),
});
export type PaymentSessionListView = z.infer<typeof PaymentSessionListViewSchema>;

export const CreatePaymentSessionResponseViewSchema = z.object({
  paymentSessionId: z.string().min(1),
  status: PaymentStatusViewSchema,
  provider: z.string().min(1),
  method: PaymentMethodViewSchema.optional(),
  totalAmount: z.object({
    amountMinor: z.number().int().positive().safe(),
    currency: z.string().regex(/^[A-Z]{3}$/),
  }),
  splits: z.array(PaymentSplitViewSchema).min(1),
  providerReference: z.string().optional(),
  clientAction: PaymentClientActionViewSchema,
  idempotentReplay: z.boolean(),
  createdAt: z.string(),
});
export type CreatePaymentSessionResponseView = z.infer<
  typeof CreatePaymentSessionResponseViewSchema
>;
