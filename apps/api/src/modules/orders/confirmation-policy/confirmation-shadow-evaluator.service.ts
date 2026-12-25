/**
 * Shadow confirmation policy evaluator.
 *
 * Consumes the durable order-created event stream and records what the
 * confirmation policy would have decided, without altering any real order.
 * Follows the same operational posture as the delivery worker: internal
 * system actor, bounded batches, short independent transactions, per-order
 * failure isolation, idempotent writes keyed by unique constraint.
 *
 * Evaluation is deliberately once per order in release 1: the row uniqueness
 * on order_id makes repeats no-ops, and re-evaluation as facts change is an
 * enforcement-milestone concern documented in the architecture decision.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ulid } from 'ulid';

import { AuthContextManager } from '../../../prisma/auth-context.extension';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  decideConfirmationEligibility,
  type ConfirmationFacts,
  type ConfirmationLineFacts,
} from './confirmation-eligibility';

const DEFAULT_BATCH_SIZE = 25;
const MAX_BATCH_SIZE = 100;

function boundedInteger(value: number, fallback: number, ceiling: number): number {
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.floor(value), ceiling);
}

@Injectable()
export class ConfirmationShadowEvaluatorService {
  private readonly logger = new Logger(ConfirmationShadowEvaluatorService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Payment configuration mirrors the provider registry semantics exactly
   * (`PAYMENT_PROVIDER_DRIVER=disabled` means payments are off). Read
   * directly because importing the payments module here would create a
   * module circularity; the registry remains the semantic authority.
   */
  private paymentProviderConfigured(): boolean {
    return (process.env.PAYMENT_PROVIDER_DRIVER ?? 'sandbox') !== 'disabled';
  }

  /**
   * Evaluates up to `limit` order-created events lacking decisions in
   * independent short transactions. One poisoned order never blocks the rest
   * of the backlog: failed orders are skipped within the pass and retried on
   * later passes because no decision row exists for them yet.
   */
  async evaluatePendingOrders(limit = DEFAULT_BATCH_SIZE): Promise<number> {
    return AuthContextManager.withInternalContext(
      'cron',
      'confirmation-shadow-evaluator',
      'Shadow confirmation policy evaluation',
      async () => {
        const bounded = boundedInteger(limit, DEFAULT_BATCH_SIZE, MAX_BATCH_SIZE);
        let completed = 0;
        const failedOrderIds = new Set<string>();
        while (completed + failedOrderIds.size < bounded) {
          try {
            const evaluated = await this.evaluateNextOrder(failedOrderIds);
            if (!evaluated) break;
            completed += 1;
          } catch (error) {
            const orderId = (error as { shadowEvaluationOrderId?: string }).shadowEvaluationOrderId;
            if (!orderId) throw error;
            failedOrderIds.add(orderId);
            this.logger.warn('Shadow evaluation failed for one order; continuing scan', {
              orderId,
              errorName: error instanceof Error ? error.name : 'unknown',
            });
          }
        }
        return completed;
      },
    );
  }

  /** Evaluates the oldest unevaluated order-created event in one transaction. */
  private async evaluateNextOrder(excludeOrderIds?: ReadonlySet<string>): Promise<boolean> {
    let selectedOrderId: string | null = null;
    try {
      return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
        const tx = txUnknown as unknown as {
          $queryRawUnsafe: <T>(query: string, ...values: unknown[]) => Promise<T>;
          $executeRawUnsafe: (query: string, ...values: unknown[]) => Promise<number>;
        };

        const exclusions =
          excludeOrderIds && excludeOrderIds.size > 0 ? [...excludeOrderIds] : null;
        const candidates = await tx.$queryRawUnsafe<Array<{ aggregate_id: string }>>(
          `SELECT e.aggregate_id
             FROM order_events e
            WHERE e.event_type = 'order_created'
              AND NOT EXISTS (
                SELECT 1 FROM order_confirmation_decisions d
                 WHERE d.order_id = e.aggregate_id
              )
              ${exclusions ? 'AND e.aggregate_id <> ALL($1)' : ''}
            ORDER BY e.occurred_at ASC
            LIMIT 1
            FOR UPDATE OF e SKIP LOCKED`,
          ...(exclusions ? [exclusions] : []),
        );
        const candidate = candidates[0];
        if (!candidate) return false;
        selectedOrderId = candidate.aggregate_id;

        const facts = await this.assembleFacts(tx, candidate.aggregate_id);
        const outcome = decideConfirmationEligibility(facts);

        // Idempotent by unique constraint: a concurrent evaluator inserts or
        // does nothing, and exactly one decision row ever exists per order.
        await tx.$executeRawUnsafe(
          `INSERT INTO order_confirmation_decisions
             (id, order_id, tenant_id, mode, decision, reason_codes, fact_snapshot,
              policy_version, evaluated_at, created_at)
           VALUES ($1, $2, $3, 'shadow', $4, $5::jsonb, $6::jsonb, $7, now(), now())
           ON CONFLICT (order_id) DO NOTHING`,
          ulid(),
          candidate.aggregate_id,
          facts.tenantId,
          outcome.decision,
          JSON.stringify(outcome.reasonCodes),
          JSON.stringify(this.snapshotOf(facts)),
          outcome.policyVersion,
        );
        return true;
      });
    } catch (error) {
      if (selectedOrderId && error instanceof Error) {
        (error as { shadowEvaluationOrderId?: string }).shadowEvaluationOrderId = selectedOrderId;
      }
      throw error;
    }
  }

  /**
   * Assembles evaluation facts inside the evaluation transaction so the
   * decision is consistent with one snapshot of the world.
   */
  private async assembleFacts(
    tx: {
      $queryRawUnsafe: <T>(query: string, ...values: unknown[]) => Promise<T>;
    },
    orderId: string,
  ): Promise<ConfirmationFacts> {
    const orders = await tx.$queryRawUnsafe<
      Array<{ id: string; tenant_id: string; metadata: unknown; status: string }>
    >(`SELECT id, tenant_id, metadata, status FROM orders WHERE id = $1`, orderId);
    const order = orders[0];
    if (!order) {
      // Orphaned events occur in production-shaped data (orders removed by
      // fixture cleanup or rare operational repair). The evaluation input is
      // incomplete by definition; fail closed rather than skip silently.
      return this.incompleteFacts(orderId, 'unknown');
    }

    const lines = await tx.$queryRawUnsafe<
      Array<{
        quantity: number;
        catalog_variant_id: string;
        inventory_reservation_id: string | null;
        inventory_item_exists: boolean;
        inventory_tracked: boolean;
        reservation_active: boolean;
      }>
    >(
      `SELECT oi.quantity,
              oi.catalog_variant_id,
              oi.inventory_reservation_id,
              (ii.id IS NOT NULL) AS inventory_item_exists,
              (ii.id IS NOT NULL AND ii.is_active) AS inventory_tracked,
              (r.id IS NOT NULL
                AND r.status = 'active'
                AND r.released_at IS NULL
                AND (r.expires_at IS NULL OR r.expires_at > now())) AS reservation_active
         FROM order_items oi
         LEFT JOIN inventory_items ii
           ON ii.tenant_id = oi.tenant_id AND ii.catalog_variant_id = oi.catalog_variant_id
         LEFT JOIN inventory_reservations r
           ON r.id = oi.inventory_reservation_id
        WHERE oi.order_id = $1`,
      orderId,
    );

    const preferences = await tx.$queryRawUnsafe<Array<{ automatic_confirmation_opt_in: boolean }>>(
      `SELECT automatic_confirmation_opt_in
         FROM tenant_confirmation_preferences
        WHERE tenant_id = $1`,
      order.tenant_id,
    );

    const flags = await tx.$queryRawUnsafe<Array<{ count: bigint | number }>>(
      `SELECT count(*)::int AS count FROM tenant_governance_flags WHERE tenant_id = $1`,
      order.tenant_id,
    );

    const metadata =
      order.metadata && typeof order.metadata === 'object'
        ? (order.metadata as Record<string, unknown>)
        : {};
    const method =
      typeof metadata['paymentMethodId'] === 'string' ? metadata['paymentMethodId'] : null;
    const paymentObligation =
      method && method !== 'cash_on_delivery' ? 'prepay_required' : 'cash_on_delivery';

    return {
      orderId: order.id,
      tenantId: order.tenant_id,
      merchantOptedIn: preferences[0]?.automatic_confirmation_opt_in === true,
      lines: lines.map<ConfirmationLineFacts>((line) => ({
        quantity: line.quantity,
        inventoryItemExists: line.inventory_item_exists,
        inventoryTracked: line.inventory_tracked,
        reservationActive: line.reservation_active,
      })),
      paymentObligation,
      // Release 1 checkout is cash-on-delivery only; verified prepayment
      // evidence never exists because no verified provider flow is live.
      verifiedPaymentEvidence: false,
      paymentProviderConfigured: this.paymentProviderConfigured(),
      unresolvedException: Number(flags[0]?.count ?? 0) > 0,
      // Checkout does not capture accepted-terms snapshots yet; the engine
      // measures the gap honestly rather than bypassing it.
      termsSnapshotPresent: false,
      factsComplete: true,
    };
  }

  private incompleteFacts(orderId: string, tenantId: string): ConfirmationFacts {
    return {
      orderId,
      tenantId,
      merchantOptedIn: false,
      lines: [],
      paymentObligation: 'cash_on_delivery',
      verifiedPaymentEvidence: false,
      paymentProviderConfigured: false,
      unresolvedException: false,
      termsSnapshotPresent: false,
      factsComplete: false,
    };
  }

  /**
   * Fact snapshots contain identifiers, quantities, and boolean states only.
   * Buyer contact details never enter policy evidence.
   */
  private snapshotOf(facts: ConfirmationFacts): Record<string, unknown> {
    return {
      merchantOptedIn: facts.merchantOptedIn,
      lineCount: facts.lines.length,
      linesAllTracked: facts.lines.every(
        (line) => line.inventoryItemExists && line.inventoryTracked,
      ),
      linesAllReserved: facts.lines.every((line) => line.reservationActive),
      paymentObligation: facts.paymentObligation,
      verifiedPaymentEvidence: facts.verifiedPaymentEvidence,
      paymentProviderConfigured: facts.paymentProviderConfigured,
      unresolvedException: facts.unresolvedException,
      termsSnapshotPresent: facts.termsSnapshotPresent,
      factsComplete: facts.factsComplete,
    };
  }
}
