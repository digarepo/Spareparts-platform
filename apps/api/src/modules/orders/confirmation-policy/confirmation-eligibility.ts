/**
 * Confirmation policy decision engine.
 *
 * Pure decision logic over assembled facts: no IO, no time source, no
 * randomness. The same engine decides shadow evaluations today and would
 * decide enforcement later, so what shadow mode measures is exactly what
 * enforcement would do. Every ineligible decision carries machine-readable
 * reason codes; eligibility requires the empty reason set.
 *
 * Policy version 1. Bumping the version is how enforcement-relevant input
 * changes stay auditable against historical shadow evidence.
 */

export const CONFIRMATION_POLICY_VERSION = '1';

export const ConfirmationReasonCodes = [
  'merchant_not_opted_in',
  'stock_not_reliably_tracked',
  'reservation_not_active',
  'payment_required_not_verified',
  'unresolved_exception',
  'terms_not_snapshotted',
  'evaluation_input_missing',
] as const;
export type ConfirmationReasonCode = (typeof ConfirmationReasonCodes)[number];

/** One order line as assembled for evaluation. */
export interface ConfirmationLineFacts {
  /** Quantity ordered. */
  quantity: number;
  /** Whether a tracked inventory item exists for this line. */
  inventoryItemExists: boolean;
  /** Whether the inventory item tracks quantities authoritatively. */
  inventoryTracked: boolean;
  /** Whether an active successful reservation backs this line right now. */
  reservationActive: boolean;
}

/** Facts assembled for one order evaluation. */
export interface ConfirmationFacts {
  orderId: string;
  tenantId: string;
  /** The tenant's explicit automatic-confirmation opt-in. */
  merchantOptedIn: boolean;
  /** Order lines; an empty array is an input failure, never eligibility. */
  lines: ConfirmationLineFacts[];
  /**
   * Payment obligation shape. `cash_on_delivery` collects at handover and
   * never requires prepayment evidence for confirmation. `prepay_required`
   * demands verified authoritative payment evidence before confirmation.
   */
  paymentObligation: 'cash_on_delivery' | 'prepay_required';
  /** Authoritative verified payment evidence exists (never client-asserted). */
  verifiedPaymentEvidence: boolean;
  /** A payment provider is configured at all in this environment. */
  paymentProviderConfigured: boolean;
  /** An unresolved governance or fraud exception blocks automatic commitment. */
  unresolvedException: boolean;
  /** The accepted-terms snapshot required for automatic commitment exists. */
  termsSnapshotPresent: boolean;
  /** False when any required fact could not be assembled; fails closed. */
  factsComplete: boolean;
}

export interface ConfirmationDecision {
  decision: 'eligible' | 'ineligible';
  reasonCodes: ConfirmationReasonCode[];
  policyVersion: string;
}

/**
 * Evaluates confirmation eligibility. Evaluation order does not affect the
 * outcome: every failing input contributes its reason so partial outcomes are
 * explainable rather than a single opaque first failure.
 */
export function decideConfirmationEligibility(facts: ConfirmationFacts): ConfirmationDecision {
  const reasonCodes: ConfirmationReasonCode[] = [];

  if (!facts.factsComplete || facts.lines.length === 0) {
    reasonCodes.push('evaluation_input_missing');
  }
  if (!facts.merchantOptedIn) {
    reasonCodes.push('merchant_not_opted_in');
  }
  if (
    facts.lines.length > 0 &&
    facts.lines.some((line) => !line.inventoryItemExists || !line.inventoryTracked)
  ) {
    reasonCodes.push('stock_not_reliably_tracked');
  }
  if (facts.lines.length > 0 && facts.lines.some((line) => !line.reservationActive)) {
    reasonCodes.push('reservation_not_active');
  }
  if (facts.paymentObligation === 'prepay_required') {
    // A payment-disabled environment must never imply payment success: without
    // a configured provider there is no path to verified evidence at all.
    if (!facts.paymentProviderConfigured || !facts.verifiedPaymentEvidence) {
      reasonCodes.push('payment_required_not_verified');
    }
  }
  if (facts.unresolvedException) {
    reasonCodes.push('unresolved_exception');
  }
  if (!facts.termsSnapshotPresent) {
    reasonCodes.push('terms_not_snapshotted');
  }

  return {
    decision: reasonCodes.length === 0 ? 'eligible' : 'ineligible',
    reasonCodes,
    policyVersion: CONFIRMATION_POLICY_VERSION,
  };
}
