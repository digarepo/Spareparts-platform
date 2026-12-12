import { z } from 'zod';

/**
 * Guest-to-account conversion contracts.
 *
 * @remarks
 * The client proves account identity with its normal customer credential and
 * proves guest possession with `x-cart-session`. No account, identity, guest,
 * cart, or order identifier is accepted in the request body. All conversion
 * selection is server-derived from those two credentials.
 */

export const GuestConversionRequestSchema = z.object({}).strict();
export type GuestConversionRequest = z.infer<typeof GuestConversionRequestSchema>;

/** Stable machine-readable denial reasons safe to expose to the converting customer. */
export const GuestConversionFailureReasonSchema = z.enum([
  'invalid_guest_session',
  'email_unverified',
  'contact_email_mismatch',
  'conversion_conflict',
  'conversion_forbidden',
]);
export type GuestConversionFailureReason = z.infer<typeof GuestConversionFailureReasonSchema>;

const InternalIdSchema = z.string().min(1).max(160);
const AuditReferenceSchema = z.string().min(1).max(160);
const CountSchema = z.number().int().nonnegative();

export const GuestCartMergeCartResultSchema = z.object({
  /** Active guest cart consumed by the conversion. */
  sourceCartId: InternalIdSchema,
  /** Customer cart that now carries the merged intent. */
  targetCartId: InternalIdSchema,
  tenantId: InternalIdSchema,
  /** `transferred` preserves the whole cart row; `merged` combines into an existing customer cart. */
  mode: z.enum(['transferred', 'merged']),
  lineCount: CountSchema,
  combinedLineCount: CountSchema,
  /** True when quantity combination forced a choice between differing observed price snapshots. */
  requiresValidation: z.boolean(),
});
export type GuestCartMergeCartResult = z.infer<typeof GuestCartMergeCartResultSchema>;

export const GuestCartMergeResponseSchema = z.object({
  status: z.enum(['merged', 'noop']),
  claimReference: AuditReferenceSchema,
  mergedCartCount: CountSchema,
  mergedLineCount: CountSchema,
  combinedLineCount: CountSchema,
  requiresValidation: z.boolean(),
  carts: z.array(GuestCartMergeCartResultSchema),
});
export type GuestCartMergeResponse = z.infer<typeof GuestCartMergeResponseSchema>;

export const GuestOrderClaimResponseSchema = z.object({
  status: z.enum(['claimed', 'noop']),
  claimReference: AuditReferenceSchema,
  /** Orders whose ownership changed in this invocation. Empty on an idempotent replay. */
  claimedOrderIds: z.array(InternalIdSchema).max(100),
  /** Orders proven by prior successful audit evidence for the same account and guest session. */
  alreadyClaimedOrderIds: z.array(InternalIdSchema),
  claimedOrderCount: CountSchema.max(100),
  /** Eligible orders deferred by the fixed server-side batch bound. */
  remainingEligibleCount: CountSchema,
  /** Fixed maximum number of orders ownership-transferred in one invocation. */
  boundedClaimLimit: z.number().int().positive().max(100),
});
export type GuestOrderClaimResponse = z.infer<typeof GuestOrderClaimResponseSchema>;
