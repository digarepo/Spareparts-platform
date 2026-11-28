import { z } from 'zod';
import {
  PaymentCustomerIdSchema,
  PaymentIdSchema,
  PaymentOrderIdSchema,
  PaymentTenantIdSchema,
} from './identifiers';
import { NonNegativeMoneyMinorSchema } from './money';

/**
 * Explicit payment coverage evaluation for one tenant obligation.
 *
 * @remarks Coverage answers only whether the financial obligation is satisfied.
 * It never answers whether the order is complete and must not mutate order
 * meaning.
 */

/** Closed coverage outcomes for one tenant obligation. */
export const PaymentCoverageStatusSchema = z.enum(['insufficient', 'partial', 'complete']);
export type PaymentCoverageStatus = z.infer<typeof PaymentCoverageStatusSchema>;

/** Reconstructable coverage evaluation artifact. */
export const PaymentCoverageEvaluationSchema = z.object({
  orderId: PaymentOrderIdSchema,
  tenantId: PaymentTenantIdSchema,
  amountDue: NonNegativeMoneyMinorSchema,
  amountCovered: NonNegativeMoneyMinorSchema,
  coverageStatus: PaymentCoverageStatusSchema,
  contributingPaymentIds: z.array(PaymentIdSchema),
  evaluatedAt: z.iso.datetime(),
});
export type PaymentCoverageEvaluation = z.infer<typeof PaymentCoverageEvaluationSchema>;

/** Operator-safe durable coverage projection row. */
export const PaymentCoverageProjectionViewSchema = PaymentCoverageEvaluationSchema.extend({
  customerId: PaymentCustomerIdSchema,
  updatedAt: z.iso.datetime(),
});
export type PaymentCoverageProjectionView = z.infer<typeof PaymentCoverageProjectionViewSchema>;

/** Bounded platform finance/operations coverage projection listing. */
export const PaymentCoverageProjectionListResponseSchema = z.object({
  projections: z.array(PaymentCoverageProjectionViewSchema),
});
export type PaymentCoverageProjectionListResponse = z.infer<
  typeof PaymentCoverageProjectionListResponseSchema
>;
