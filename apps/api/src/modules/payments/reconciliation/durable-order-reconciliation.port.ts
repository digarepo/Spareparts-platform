import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  decimalStringToMinorUnits,
  type PaymentCoverageEvaluation,
} from '@spareparts/contracts/payments';
import { OrderReconciliationPort } from '@spareparts/domains/payments';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuthContextManager } from '../../../prisma/auth-context.extension';

/**
 * Durable order-facing projection adapter for payment coverage facts.
 *
 * @remarks The adapter persists reconstructable financial coverage only. It
 * does not mutate order lifecycle, order status, inventory, or fulfillment.
 * Database triggers independently validate the projection against the order
 * obligation, while RLS keeps writes system-mediated.
 */
@Injectable()
export class DurableOrderReconciliationPort extends OrderReconciliationPort {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async publishPaymentCoverage(evaluation: PaymentCoverageEvaluation): Promise<void> {
    const context = {
      accountId: 'payment-coverage-projector',
      scope: 'system',
      identityId: 'payment-coverage-projector',
      isInternalSystem: true as const,
      systemType: 'cron' as const,
      reason: 'durable payment coverage projection',
    };

    await AuthContextManager.withContext(context, () =>
      AuthContextManager.withRlsTransaction(this.prisma.db, async (tx) => {
        const client = tx as Prisma.TransactionClient;
        const order = await client.order.findUnique({
          where: { id: evaluation.orderId },
          select: { id: true, tenantId: true, customerId: true, totalAmount: true, currency: true },
        });
        if (!order || order.tenantId !== evaluation.tenantId) {
          throw new Error('Coverage evaluation does not match its order obligation');
        }
        const expectedDue = decimalStringToMinorUnits(order.totalAmount, order.currency);
        if (
          expectedDue !== evaluation.amountDue.amountMinor ||
          order.currency !== evaluation.amountDue.currency ||
          evaluation.amountDue.currency !== evaluation.amountCovered.currency
        ) {
          throw new Error(
            'Coverage evaluation amount or currency contradicts its order obligation',
          );
        }

        const evaluatedAt = new Date(evaluation.evaluatedAt);
        const data = {
          tenantId: order.tenantId,
          customerId: order.customerId,
          currency: order.currency,
          amountDueMinor: BigInt(evaluation.amountDue.amountMinor),
          amountCoveredMinor: BigInt(evaluation.amountCovered.amountMinor),
          coverageStatus: evaluation.coverageStatus,
          contributingPaymentIds: evaluation.contributingPaymentIds,
          evaluatedAt,
        };

        const updated = await client.paymentCoverageProjection.updateMany({
          where: {
            orderId: evaluation.orderId,
            evaluatedAt: { lte: evaluatedAt },
          },
          data,
        });
        if (updated.count > 0) return;

        try {
          await client.paymentCoverageProjection.create({
            data: { orderId: evaluation.orderId, ...data },
          });
        } catch (error) {
          // A concurrent or newer projection may already exist. Coverage is a
          // convergent projection, so losing an older/equal evaluation is safe;
          // genuinely inconsistent facts were already rejected above and by DB
          // triggers. Unexpected non-conflict failures must remain visible.
          const code = (error as { code?: unknown }).code;
          if (code !== 'P2002') throw error;
          await client.paymentCoverageProjection.updateMany({
            where: {
              orderId: evaluation.orderId,
              evaluatedAt: { lte: evaluatedAt },
            },
            data,
          });
        }
      }),
    );
  }
}
