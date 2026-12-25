/**
 * Pure decision-engine coverage: the policy contract that shadow mode
 * measures and enforcement would apply. Every blueprint input dimension is
 * exercised independently and in combination, including payment-disabled
 * environments, COD versus prepayment, and failure-composition honesty.
 */

import { describe, expect, it } from 'vitest';

import {
  CONFIRMATION_POLICY_VERSION,
  decideConfirmationEligibility,
  type ConfirmationFacts,
} from '../confirmation-policy/confirmation-eligibility';

function eligibleFacts(): ConfirmationFacts {
  return {
    orderId: '01HZY0J8X2J4ZQ0M3Y4P7X9K1B',
    tenantId: 'tenant-1',
    merchantOptedIn: true,
    lines: [
      {
        quantity: 2,
        inventoryItemExists: true,
        inventoryTracked: true,
        reservationActive: true,
      },
    ],
    paymentObligation: 'cash_on_delivery',
    verifiedPaymentEvidence: false,
    paymentProviderConfigured: false,
    unresolvedException: false,
    termsSnapshotPresent: true,
    factsComplete: true,
  };
}

describe('decideConfirmationEligibility', () => {
  it('decides eligible when every input is satisfied and carries no reasons', () => {
    const outcome = decideConfirmationEligibility(eligibleFacts());
    expect(outcome.decision).toBe('eligible');
    expect(outcome.reasonCodes).toEqual([]);
    expect(outcome.policyVersion).toBe(CONFIRMATION_POLICY_VERSION);
  });

  it('rejects orders for merchants who never opted in', () => {
    const outcome = decideConfirmationEligibility({
      ...eligibleFacts(),
      merchantOptedIn: false,
    });
    expect(outcome.decision).toBe('ineligible');
    expect(outcome.reasonCodes).toContain('merchant_not_opted_in');
  });

  it('rejects lines without reliably tracked stock', () => {
    const untracked = decideConfirmationEligibility({
      ...eligibleFacts(),
      lines: [
        {
          quantity: 1,
          inventoryItemExists: true,
          inventoryTracked: false,
          reservationActive: true,
        },
      ],
    });
    expect(untracked.reasonCodes).toContain('stock_not_reliably_tracked');

    const missing = decideConfirmationEligibility({
      ...eligibleFacts(),
      lines: [
        {
          quantity: 1,
          inventoryItemExists: false,
          inventoryTracked: false,
          reservationActive: true,
        },
      ],
    });
    expect(missing.reasonCodes).toContain('stock_not_reliably_tracked');
  });

  it('rejects stale stock: expired or released reservations are not commitments', () => {
    const outcome = decideConfirmationEligibility({
      ...eligibleFacts(),
      lines: [
        {
          quantity: 1,
          inventoryItemExists: true,
          inventoryTracked: true,
          reservationActive: false,
        },
      ],
    });
    expect(outcome.reasonCodes).toContain('reservation_not_active');
  });

  it('does not require payment evidence for cash on delivery orders', () => {
    const outcome = decideConfirmationEligibility({
      ...eligibleFacts(),
      paymentObligation: 'cash_on_delivery',
      verifiedPaymentEvidence: false,
      paymentProviderConfigured: false,
    });
    expect(outcome.reasonCodes).not.toContain('payment_required_not_verified');
  });

  it('rejects prepayment orders without verified evidence even with a provider configured', () => {
    const outcome = decideConfirmationEligibility({
      ...eligibleFacts(),
      paymentObligation: 'prepay_required',
      verifiedPaymentEvidence: false,
      paymentProviderConfigured: true,
    });
    expect(outcome.reasonCodes).toContain('payment_required_not_verified');
  });

  it('a payment-disabled environment never implies payment success', () => {
    const outcome = decideConfirmationEligibility({
      ...eligibleFacts(),
      paymentObligation: 'prepay_required',
      // Even if some evidence-shaped object existed, a disabled environment
      // cannot have produced verified evidence through a real provider.
      verifiedPaymentEvidence: true,
      paymentProviderConfigured: false,
    });
    expect(outcome.decision).toBe('ineligible');
    expect(outcome.reasonCodes).toContain('payment_required_not_verified');
  });

  it('accepts prepayment orders only with verified evidence and a live provider', () => {
    const outcome = decideConfirmationEligibility({
      ...eligibleFacts(),
      paymentObligation: 'prepay_required',
      verifiedPaymentEvidence: true,
      paymentProviderConfigured: true,
    });
    expect(outcome.reasonCodes).not.toContain('payment_required_not_verified');
  });

  it('rejects orders with unresolved exceptions', () => {
    const outcome = decideConfirmationEligibility({
      ...eligibleFacts(),
      unresolvedException: true,
    });
    expect(outcome.reasonCodes).toContain('unresolved_exception');
  });

  it('rejects orders whose accepted terms were never snapshotted', () => {
    const outcome = decideConfirmationEligibility({
      ...eligibleFacts(),
      termsSnapshotPresent: false,
    });
    expect(outcome.reasonCodes).toContain('terms_not_snapshotted');
  });

  it('fails closed when evaluation input is incomplete or empty', () => {
    const incomplete = decideConfirmationEligibility({
      ...eligibleFacts(),
      factsComplete: false,
    });
    expect(incomplete.decision).toBe('ineligible');
    expect(incomplete.reasonCodes).toContain('evaluation_input_missing');

    const empty = decideConfirmationEligibility({ ...eligibleFacts(), lines: [] });
    expect(empty.reasonCodes).toContain('evaluation_input_missing');
  });

  it('composes every failing input into a complete explanation rather than one opaque failure', () => {
    const outcome = decideConfirmationEligibility({
      orderId: '01HZY0J8X2J4ZQ0M3Y4P7X9K1B',
      tenantId: 'tenant-1',
      merchantOptedIn: false,
      lines: [
        {
          quantity: 1,
          inventoryItemExists: false,
          inventoryTracked: false,
          reservationActive: false,
        },
      ],
      paymentObligation: 'prepay_required',
      verifiedPaymentEvidence: false,
      paymentProviderConfigured: false,
      unresolvedException: true,
      termsSnapshotPresent: false,
      factsComplete: true,
    });
    expect(outcome.decision).toBe('ineligible');
    expect(outcome.reasonCodes).toEqual(
      expect.arrayContaining([
        'merchant_not_opted_in',
        'stock_not_reliably_tracked',
        'reservation_not_active',
        'payment_required_not_verified',
        'unresolved_exception',
        'terms_not_snapshotted',
      ]),
    );
  });
});
