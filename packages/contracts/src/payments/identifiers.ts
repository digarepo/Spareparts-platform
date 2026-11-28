import { z } from 'zod';

/**
 * Payment-domain identifiers.
 *
 * @remarks
 * - **Scope:** platform payment contracts.
 * - **Authority:** payment persistence boundary; provider references never
 *   become internal identifiers.
 * - **Invariants:** internal identifiers are ULIDs. Customer identifiers are
 *   opaque because guest checkout uses possession-scoped synthetic customer
 *   contexts rather than account ULIDs.
 */

/** Stable identifier for one payment meaning attached to one tenant obligation. */
export const PaymentIdSchema = z.ulid();
export type PaymentId = z.infer<typeof PaymentIdSchema>;

/** Stable identifier for one provider-facing payment attempt. */
export const PaymentAttemptIdSchema = z.ulid();
export type PaymentAttemptId = z.infer<typeof PaymentAttemptIdSchema>;

/** Stable identifier for one customer-facing payment session. */
export const PaymentSessionIdSchema = z.ulid();
export type PaymentSessionId = z.infer<typeof PaymentSessionIdSchema>;

/** Stable identifier for one immutable per-tenant payment session split. */
export const PaymentSplitIdSchema = z.ulid();
export type PaymentSplitId = z.infer<typeof PaymentSplitIdSchema>;

/** Stable identifier for one escrow control record. */
export const EscrowControlIdSchema = z.ulid();
export type EscrowControlId = z.infer<typeof EscrowControlIdSchema>;

/** Stable identifier for one append-only provider event inbox row. */
export const PaymentProviderEventIdSchema = z.ulid();
export type PaymentProviderEventId = z.infer<typeof PaymentProviderEventIdSchema>;

/** Order referenced by a payment. Internal order identifiers are ULIDs. */
export const PaymentOrderIdSchema = z.ulid();
export type PaymentOrderId = z.infer<typeof PaymentOrderIdSchema>;

/** Tenant obligation scope referenced by a payment. */
export const PaymentTenantIdSchema = z.ulid();
export type PaymentTenantId = z.infer<typeof PaymentTenantIdSchema>;

/**
 * Opaque customer/possession identity.
 *
 * @remarks Account customers use account identifiers; guests use the synthetic
 * possession identity established by the cart-session boundary. The contract
 * intentionally does not expose or infer which representation is present.
 */
export const PaymentCustomerIdSchema = z.string().min(1).max(128);
export type PaymentCustomerId = z.infer<typeof PaymentCustomerIdSchema>;

/**
 * Provider-owned transaction/reference identifier.
 *
 * @remarks External providers control this format. It is stored only as an
 * audit/reference value and is never parsed for internal meaning.
 */
export const ProviderReferenceSchema = z.string().min(1).max(255).trim();
export type ProviderReference = z.infer<typeof ProviderReferenceSchema>;

/** Client-supplied replay-protection key for payment initiation. */
export const PaymentIdempotencyKeySchema = z.string().min(8).max(255);
export type PaymentIdempotencyKey = z.infer<typeof PaymentIdempotencyKeySchema>;
