import type {
  MoneyMinor,
  PaymentCoverageEvaluation,
  PaymentCoverageStatus,
  PaymentId,
  PaymentStatus,
} from '@spareparts/contracts/payments';

/** Payment fact used by explicit coverage evaluation. */
export interface CoveragePaymentFact {
  id: PaymentId;
  status: PaymentStatus;
  amount: MoneyMinor;
}

/**
 * Evaluates coverage for exactly one tenant obligation.
 *
 * @remarks Only successful payment facts count as covered. Refunded payments
 * do not count because the current schema has no partial-refund amounts; when
 * refund records are introduced, this function must consume those additive
 * correction records instead of inferring from payment status alone.
 */
export function evaluatePaymentCoverage(input: {
  orderId: string;
  tenantId: string;
  amountDue: MoneyMinor;
  payments: readonly CoveragePaymentFact[];
  evaluatedAt?: Date;
}): PaymentCoverageEvaluation {
  const contributing = input.payments
    .filter(
      (payment) =>
        payment.status === 'succeeded' && payment.amount.currency === input.amountDue.currency,
    )
    .sort((left, right) => left.id.localeCompare(right.id));
  const covered = contributing.reduce((total, payment) => total + payment.amount.amountMinor, 0);
  const coverageStatus: PaymentCoverageStatus =
    covered >= input.amountDue.amountMinor ? 'complete' : covered > 0 ? 'partial' : 'insufficient';

  return {
    orderId: input.orderId,
    tenantId: input.tenantId,
    amountDue: input.amountDue,
    amountCovered: { amountMinor: covered, currency: input.amountDue.currency },
    coverageStatus,
    contributingPaymentIds: contributing.map((payment) => payment.id),
    evaluatedAt: (input.evaluatedAt ?? new Date()).toISOString(),
  };
}
