import type { PaymentCoverageEvaluation } from '@spareparts/contracts/payments';

/**
 * Boundary through which payment coverage facts are emitted to order-facing
 * application infrastructure.
 *
 * @remarks Implementations may project, log, or forward the evaluation, but
 * must not mutate order meaning. Orders remain the obligation authority; this
 * port communicates reconstructable financial facts only.
 */
export abstract class OrderReconciliationPort {
  abstract publishPaymentCoverage(evaluation: PaymentCoverageEvaluation): Promise<void>;
}
