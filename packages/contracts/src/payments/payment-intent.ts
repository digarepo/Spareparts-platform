import { z } from 'zod';
import {
  PaymentAttemptIdSchema,
  PaymentCustomerIdSchema,
  PaymentIdempotencyKeySchema,
  PaymentIdSchema,
  PaymentOrderIdSchema,
  PaymentTenantIdSchema,
  ProviderReferenceSchema,
} from './identifiers';
import { MoneyMinorSchema } from './money';

/**
 * Payment intent and attempt contracts.
 *
 * @remarks
 * - Payment state is financial truth only; it never creates, cancels, or
 *   redefines an order.
 * - A payment is scoped to exactly one order obligation and tenant.
 * - Provider artifacts are opaque and must not be interpreted by clients.
 */

/** Closed payment lifecycle states. */
export const PaymentStatusSchema = z.enum([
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
export type PaymentStatus = z.infer<typeof PaymentStatusSchema>;

/** Closed provider-attempt lifecycle states. */
export const PaymentAttemptStatusSchema = z.enum([
  'initiated',
  'redirected',
  'processing',
  'completed',
  'failed',
  'timeout',
]);
export type PaymentAttemptStatus = z.infer<typeof PaymentAttemptStatusSchema>;

/** Payment method families exposed to customers. */
export const PaymentMethodSchema = z.enum(['mobile_money', 'card', 'bank_transfer']);
export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;

/** Provider name remaining deliberately opaque at contract level. */
export const PaymentProviderSchema = z.string().min(1).max(64);
export type PaymentProvider = z.infer<typeof PaymentProviderSchema>;

/**
 * Online payment methods enabled by the configured provider.
 *
 * @remarks Derived from server-side provider capabilities, never from client
 * input. An empty list means online payments are unavailable; cash on
 * delivery is an order-level method and is never reported here.
 */
export const PaymentMethodsResponseSchema = z.object({
  methods: z.array(PaymentMethodSchema),
});
export type PaymentMethodsResponse = z.infer<typeof PaymentMethodsResponseSchema>;

/**
 * Customer request to initiate payment for an existing order obligation.
 *
 * @remarks `amount` is intentionally absent: the server derives financial
 * truth from the order snapshot. `tenantId` is required as an explicit scope
 * assertion and must match the order server-side.
 */
export const CreatePaymentIntentRequestSchema = z.object({
  orderId: PaymentOrderIdSchema,
  tenantId: PaymentTenantIdSchema,
  method: PaymentMethodSchema,
  provider: PaymentProviderSchema.optional(),
  idempotencyKey: PaymentIdempotencyKeySchema.optional(),
  returnUrl: z.url().optional(),
  cancelUrl: z.url().optional(),
});
export type CreatePaymentIntentRequest = z.infer<typeof CreatePaymentIntentRequestSchema>;

/** Customer-safe next action needed to continue a provider flow. */
export const PaymentClientActionSchema = z.object({
  type: z.enum(['none', 'redirect', 'instructions']),
  url: z.url().optional(),
  token: z.string().min(1).optional(),
  instructions: z.string().min(1).optional(),
});
export type PaymentClientAction = z.infer<typeof PaymentClientActionSchema>;

/** Response returned when a payment intent/attempt is created or replayed. */
export const CreatePaymentIntentResponseSchema = z.object({
  paymentId: PaymentIdSchema,
  paymentAttemptId: PaymentAttemptIdSchema,
  status: PaymentStatusSchema,
  attemptStatus: PaymentAttemptStatusSchema,
  provider: PaymentProviderSchema,
  method: PaymentMethodSchema.optional(),
  amount: MoneyMinorSchema,
  providerReference: ProviderReferenceSchema.optional(),
  clientAction: PaymentClientActionSchema,
  idempotentReplay: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type CreatePaymentIntentResponse = z.infer<typeof CreatePaymentIntentResponseSchema>;

/** Customer-safe payment attempt view. Raw provider payloads are excluded. */
export const PaymentAttemptViewSchema = z.object({
  id: PaymentAttemptIdSchema,
  paymentId: PaymentIdSchema,
  status: PaymentAttemptStatusSchema,
  providerReference: ProviderReferenceSchema.optional(),
  failureReason: z.string().optional(),
  clientAction: PaymentClientActionSchema.optional(),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().optional(),
});
export type PaymentAttemptView = z.infer<typeof PaymentAttemptViewSchema>;

/** Customer/tenant-safe payment view scoped to one tenant obligation. */
export const PaymentViewSchema = z.object({
  id: PaymentIdSchema,
  orderId: PaymentOrderIdSchema,
  tenantId: PaymentTenantIdSchema,
  customerId: PaymentCustomerIdSchema,
  status: PaymentStatusSchema,
  provider: PaymentProviderSchema,
  method: PaymentMethodSchema.optional(),
  amount: MoneyMinorSchema,
  attempts: z.array(PaymentAttemptViewSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type PaymentView = z.infer<typeof PaymentViewSchema>;

/** Privacy-safe tenant payment list row. Customer references and provider artifacts are excluded. */
export const TenantPaymentListItemSchema = z.object({
  id: PaymentIdSchema,
  orderId: PaymentOrderIdSchema,
  status: PaymentStatusSchema,
  provider: PaymentProviderSchema,
  method: PaymentMethodSchema.optional(),
  amount: MoneyMinorSchema,
  latestFailureReason: z.string().optional(),
  /**
   * Number of payment rows on the same order. Greater than one means the
   * order has repeated payment episodes (for example a retry after a
   * failure), which the presentation must distinguish from independent
   * orders so rows are never mistaken for separate order outcomes.
   */
  orderPaymentCount: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type TenantPaymentListItem = z.infer<typeof TenantPaymentListItemSchema>;

/** Paginated tenant payment outcomes list. */
export const TenantPaymentListResponseSchema = z.object({
  payments: z.array(TenantPaymentListItemSchema),
  pagination: z.object({
    page: z.number().int().min(1),
    limit: z.number().int().min(1).max(100),
    total: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
  }),
});
export type TenantPaymentListResponse = z.infer<typeof TenantPaymentListResponseSchema>;

/** Tenant payment outcomes summary: lifecycle counts and failure reason codes. */
export const TenantPaymentOutcomesSummarySchema = z.object({
  counts: z.object({
    paid: z.number().int().nonnegative(),
    unpaid: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    refunded: z.number().int().nonnegative(),
  }),
  failureReasons: z.array(
    z.object({
      reason: z.string(),
      count: z.number().int().nonnegative(),
    }),
  ),
});
export type TenantPaymentOutcomesSummary = z.infer<typeof TenantPaymentOutcomesSummarySchema>;

/** Privacy-safe tenant payment detail. Customer identity, customer-actionable client actions, and raw provider payloads are excluded. */
export const TenantPaymentDetailSchema = z.object({
  id: PaymentIdSchema,
  orderId: PaymentOrderIdSchema,
  tenantId: PaymentTenantIdSchema,
  status: PaymentStatusSchema,
  provider: PaymentProviderSchema,
  method: PaymentMethodSchema.optional(),
  amount: MoneyMinorSchema,
  attempts: z.array(
    z.object({
      id: PaymentAttemptIdSchema,
      paymentId: PaymentIdSchema,
      status: PaymentAttemptStatusSchema,
      failureReason: z.string().optional(),
      createdAt: z.iso.datetime(),
      completedAt: z.iso.datetime().optional(),
    }),
  ),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type TenantPaymentDetail = z.infer<typeof TenantPaymentDetailSchema>;

/** Payment collection for one order. */
export const PaymentListViewSchema = z.object({
  payments: z.array(PaymentViewSchema),
});
export type PaymentListView = z.infer<typeof PaymentListViewSchema>;

const PAYMENT_TRANSITIONS: Readonly<Record<PaymentStatus, readonly PaymentStatus[]>> = {
  pending: ['processing', 'failed', 'cancelled', 'expired'],
  processing: ['authorized', 'held', 'succeeded', 'failed', 'cancelled', 'expired'],
  authorized: ['held', 'succeeded', 'cancelled', 'expired'],
  held: ['succeeded', 'cancelled', 'refunded'],
  succeeded: ['refunded'],
  failed: [],
  cancelled: [],
  expired: [],
  refunded: [],
};

/** Returns whether a payment lifecycle transition is explicitly permitted. */
export function isValidPaymentStatusTransition(from: PaymentStatus, to: PaymentStatus): boolean {
  return PAYMENT_TRANSITIONS[from].includes(to);
}

const ATTEMPT_TRANSITIONS: Readonly<Record<PaymentAttemptStatus, readonly PaymentAttemptStatus[]>> =
  {
    initiated: ['redirected', 'processing', 'failed', 'timeout'],
    redirected: ['processing', 'failed', 'timeout'],
    processing: ['completed', 'failed', 'timeout'],
    completed: [],
    failed: [],
    timeout: [],
  };

/** Returns whether an attempt lifecycle transition is explicitly permitted. */
export function isValidPaymentAttemptStatusTransition(
  from: PaymentAttemptStatus,
  to: PaymentAttemptStatus,
): boolean {
  return ATTEMPT_TRANSITIONS[from].includes(to);
}
