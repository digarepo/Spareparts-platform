import { z } from 'zod';
import {
  EscrowControlIdSchema,
  PaymentIdempotencyKeySchema,
  PaymentSessionIdSchema,
  PaymentSplitIdSchema,
  PaymentTenantIdSchema,
} from './identifiers';
import { MoneyMinorSchema } from './money';

/**
 * Escrow control and resolution contracts.
 *
 * @remarks Escrow is financial control, not payment success, fulfillment
 * completion, or settlement. Resolution is explicit, platform-governed, and
 * per tenant obligation split.
 */

/** Closed escrow control states. */
export const EscrowControlStatusSchema = z.enum(['held', 'in_escrow', 'released', 'returned']);
export type EscrowControlStatus = z.infer<typeof EscrowControlStatusSchema>;

/** Terminal escrow resolution meanings. */
export const EscrowResolutionSchema = z.enum([
  'released_to_tenant',
  'returned_to_customer',
  'policy_redirect',
]);
export type EscrowResolution = z.infer<typeof EscrowResolutionSchema>;

/** Reason classifications for escrow resolution. */
export const EscrowResolutionReasonSchema = z.enum([
  'fulfillment_completed',
  'order_cancelled',
  'customer_dispute',
  'tenant_unable_to_fulfill',
  'policy_redirect',
  'manual_platform_review',
]);
export type EscrowResolutionReason = z.infer<typeof EscrowResolutionReasonSchema>;

/** Customer/tenant/platform-safe escrow control state. */
export const EscrowControlViewSchema = z.object({
  id: EscrowControlIdSchema,
  paymentSessionId: PaymentSessionIdSchema,
  paymentSplitId: PaymentSplitIdSchema,
  tenantId: PaymentTenantIdSchema,
  amount: MoneyMinorSchema,
  status: EscrowControlStatusSchema,
  resolution: EscrowResolutionSchema.optional(),
  resolutionReason: EscrowResolutionReasonSchema.optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  resolvedAt: z.iso.datetime().optional(),
});
export type EscrowControlView = z.infer<typeof EscrowControlViewSchema>;

/** Platform-governed escrow resolution command. */
export const ResolveEscrowRequestSchema = z.object({
  reason: EscrowResolutionReasonSchema,
  idempotencyKey: PaymentIdempotencyKeySchema,
  note: z.string().min(1).max(1000).optional(),
});
export type ResolveEscrowRequest = z.infer<typeof ResolveEscrowRequestSchema>;

/** Escrow resolution response. */
export const ResolveEscrowResponseSchema = z.object({
  escrow: EscrowControlViewSchema,
  idempotentReplay: z.boolean(),
});
export type ResolveEscrowResponse = z.infer<typeof ResolveEscrowResponseSchema>;
