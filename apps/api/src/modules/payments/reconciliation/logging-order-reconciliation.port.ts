import { Injectable, Logger } from '@nestjs/common';
import type { PaymentCoverageEvaluation } from '@spareparts/contracts/payments';
import { OrderReconciliationPort } from '@spareparts/domains/payments';

/**
 * MVP order-reconciliation adapter.
 *
 * @remarks The platform does not yet have an order projection or cross-module
 * event bus. This adapter emits a structured application event without
 * mutating orders, preserving the payment/order authority boundary while
 * making the port explicit and replaceable.
 */
@Injectable()
export class LoggingOrderReconciliationPort extends OrderReconciliationPort {
  private readonly logger = new Logger('OrderReconciliation');

  async publishPaymentCoverage(evaluation: PaymentCoverageEvaluation): Promise<void> {
    this.logger.log('Payment coverage evaluation emitted', {
      orderId: evaluation.orderId,
      tenantId: evaluation.tenantId,
      amountDue: evaluation.amountDue,
      amountCovered: evaluation.amountCovered,
      coverageStatus: evaluation.coverageStatus,
      contributingPaymentIds: evaluation.contributingPaymentIds,
      evaluatedAt: evaluation.evaluatedAt,
    });
  }
}
