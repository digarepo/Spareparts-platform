import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { ulid } from 'ulid';

import { MetricsHooks, safeObserve } from '../../../infrastructure/observability';
import { AuthContextManager } from '../../../prisma/auth-context.extension';
import { PrismaService } from '../../../prisma/prisma.service';
import { MerchantInboxWriter } from './merchant-inbox-writer';
import { computeOrderEventRetryDelayMs } from './retry-policy';

const WORKER_KIND = 'order_event_delivery';
const DEFAULT_BATCH_SIZE = 25;
const MAX_BATCH_SIZE = 100;
const DEFAULT_CONCURRENCY = 2;
const MAX_CONCURRENCY = 8;
const DEFAULT_LEASE_MS = 30_000;
const DEFAULT_MAX_ATTEMPTS = 5;

const REMINDER_OFFSETS_MS = {
  initial: 0,
  reminder: 5 * 60_000,
  escalation: 15 * 60_000,
} as const;

export interface OrderEventWorkerPassOptions {
  workerId?: string;
  batchSize?: number;
  concurrency?: number;
  leaseMs?: number;
}

export interface OrderEventWorkerPassResult {
  fanout: number;
  claimed: number;
  delivered: number;
  suppressed: number;
  retried: number;
  dead: number;
  fenced: number;
}

export interface ClaimedDelivery {
  id: string;
  eventId: string;
  tenantId: string;
  orderId: string;
  recipientAccountId: string;
  channel: 'merchant_inbox';
  reminderStage: 'initial' | 'reminder' | 'escalation';
  attempts: number;
  maxAttempts: number;
  claimToken: string;
  eventType: string;
  eventOccurredAt: Date;
}

class ClaimFencedError extends Error {
  constructor() {
    super('CLAIM_FENCED');
    this.name = 'ClaimFencedError';
  }
}

function boundedInteger(value: number | undefined, fallback: number, maximum: number): number {
  if (!value || !Number.isFinite(value) || value < 1) return fallback;
  return Math.min(maximum, Math.floor(value));
}

export function orderEventDiagnosticReference(error: unknown): string {
  const text = error instanceof Error ? `${error.name}:${error.message}` : String(error);
  return createHash('sha256').update(text.slice(0, 500)).digest('hex').slice(0, 24);
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  operation: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await operation(items[index] as T);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Durable order-event fan-out and delivery runner.
 *
 * Claims are committed before delivery work. Completion writes are fenced by
 * the exact claim token, so a late worker cannot overwrite a newer claim.
 * Merchant-inbox insertion and delivery completion share one transaction;
 * retrying an ambiguous attempt is safe because the inbox entry is keyed by
 * the unique delivery id.
 */
@Injectable()
export class OrderEventDeliveryService {
  private readonly logger = new Logger(OrderEventDeliveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsHooks,
    private readonly inboxWriter: MerchantInboxWriter = new MerchantInboxWriter(),
  ) {}

  /** Runs one bounded worker pass under the internal cross-tenant system context. */
  async runWorkerPass(
    options: OrderEventWorkerPassOptions = {},
  ): Promise<OrderEventWorkerPassResult> {
    return this.withSystemContext(async () => {
      const workerId = options.workerId ?? `order-event-worker-${ulid()}`;
      const batchSize = boundedInteger(options.batchSize, DEFAULT_BATCH_SIZE, MAX_BATCH_SIZE);
      const concurrency = boundedInteger(options.concurrency, DEFAULT_CONCURRENCY, MAX_CONCURRENCY);
      const leaseMs = boundedInteger(options.leaseMs, DEFAULT_LEASE_MS, 10 * 60_000);
      const started = performance.now();

      await this.recordHeartbeat(workerId, { scanCompleted: false });
      try {
        const fanout = await this.fanoutPendingEvents(batchSize);
        const claims = await this.claimDueDeliveries({ workerId, batchSize, leaseMs });
        const outcomes = await mapWithConcurrency(claims, concurrency, async (claim) =>
          this.processClaim(claim),
        );
        const result: OrderEventWorkerPassResult = {
          fanout,
          claimed: claims.length,
          delivered: outcomes.filter((outcome) => outcome === 'delivered').length,
          suppressed: outcomes.filter((outcome) => outcome === 'suppressed').length,
          retried: outcomes.filter((outcome) => outcome === 'retried').length,
          dead: outcomes.filter((outcome) => outcome === 'dead').length,
          fenced: outcomes.filter((outcome) => outcome === 'fenced').length,
        };
        await this.recordHeartbeat(workerId, { scanCompleted: true });
        safeObserve(
          'order_event_worker_metrics',
          () => {
            this.metrics.incrementCounter('order_event_worker_passes_total', {
              result: 'succeeded',
            });
            this.metrics.observeLatency(
              'order_event_worker_pass_duration_ms',
              performance.now() - started,
              { dependency: 'postgres' },
            );
          },
          this.logger,
        );
        return result;
      } catch (error) {
        const errorRef = orderEventDiagnosticReference(error);
        await this.recordHeartbeat(workerId, { scanCompleted: false, errorRef }).catch(
          () => undefined,
        );
        throw error;
      }
    });
  }

  /** Fans out up to `limit` unfanned events in independent short transactions. */
  async fanoutPendingEvents(limit = DEFAULT_BATCH_SIZE): Promise<number> {
    return this.withSystemContext(async () => {
      let completed = 0;
      const bounded = boundedInteger(limit, DEFAULT_BATCH_SIZE, MAX_BATCH_SIZE);
      for (let index = 0; index < bounded; index += 1) {
        const fanned = await this.fanoutNextEvent();
        if (!fanned) break;
        completed += 1;
      }
      return completed;
    });
  }

  /** Claims due rows in one short transaction and commits the claims before delivery. */
  async claimDueDeliveries(input: {
    workerId: string;
    batchSize?: number;
    leaseMs?: number;
  }): Promise<ClaimedDelivery[]> {
    return this.withSystemContext(async () => {
      const batchSize = boundedInteger(input.batchSize, DEFAULT_BATCH_SIZE, MAX_BATCH_SIZE);
      const leaseMs = boundedInteger(input.leaseMs, DEFAULT_LEASE_MS, 10 * 60_000);
      return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;

        // A worker that crashes after its final allowed claim never records a
        // failure. Once the lease expires, that exhausted row becomes a dead
        // letter instead of being claimed forever.
        await tx.$executeRaw`
          UPDATE order_event_deliveries
          SET status = 'dead',
              completed_at = NOW(),
              outcome = 'dead_lettered',
              updated_at = NOW()
          WHERE status = 'claimed'
            AND completed_at IS NULL
            AND claim_expires_at <= NOW()
            AND attempts >= max_attempts
        `;

        const rows = await tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
          SELECT
            d.id AS "id",
            d.event_id AS "eventId",
            d.tenant_id AS "tenantId",
            d.order_id AS "orderId",
            d.recipient_account_id AS "recipientAccountId",
            d.channel AS "channel",
            d.reminder_stage AS "reminderStage",
            d.attempts AS "attempts",
            d.max_attempts AS "maxAttempts",
            e.event_type AS "eventType",
            e.occurred_at AS "eventOccurredAt"
          FROM order_event_deliveries d
          JOIN order_events e ON e.id = d.event_id
          WHERE d.completed_at IS NULL
            AND d.next_attempt_at <= NOW()
            AND (
              d.status = 'pending'
              OR (d.status = 'claimed' AND d.claim_expires_at <= NOW())
            )
            AND d.attempts < d.max_attempts
          ORDER BY d.next_attempt_at ASC, d.id ASC
          LIMIT ${batchSize}
          FOR UPDATE OF d SKIP LOCKED
        `);

        const claimed: ClaimedDelivery[] = [];
        for (const row of rows) {
          const claimToken = ulid();
          const now = new Date();
          const expires = new Date(now.getTime() + leaseMs);
          await tx.orderEventDelivery.update({
            where: { id: String(row.id) },
            data: {
              status: 'claimed',
              claimedBy: input.workerId,
              claimToken,
              claimedAt: now,
              claimExpiresAt: expires,
              lastAttemptAt: now,
              attempts: { increment: 1 },
              updatedAt: now,
            },
          });
          claimed.push({
            id: String(row.id),
            eventId: String(row.eventId),
            tenantId: String(row.tenantId),
            orderId: String(row.orderId),
            recipientAccountId: String(row.recipientAccountId),
            channel: row.channel as 'merchant_inbox',
            reminderStage: row.reminderStage as ClaimedDelivery['reminderStage'],
            attempts: Number(row.attempts) + 1,
            maxAttempts: Number(row.maxAttempts),
            claimToken,
            eventType: String(row.eventType),
            eventOccurredAt: row.eventOccurredAt as Date,
          });
        }
        return claimed;
      });
    });
  }

  private async fanoutNextEvent(): Promise<boolean> {
    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const rows = await tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
        SELECT id, tenant_id, aggregate_id, event_type, payload, occurred_at
        FROM order_events
        WHERE fanout_completed_at IS NULL
        ORDER BY occurred_at ASC, id ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      `);
      const event = rows[0];
      if (!event) return false;

      const eventType = String(event.event_type);
      if (eventType === 'order_created') {
        await this.createMerchantInboxDeliveries(tx, {
          id: String(event.id),
          tenantId: String(event.tenant_id),
          orderId: String(event.aggregate_id),
          occurredAt: event.occurred_at as Date,
        });
      } else if (eventType === 'order_status_changed') {
        await this.suppressObsoletePendingDeliveries(tx, {
          tenantId: String(event.tenant_id),
          orderId: String(event.aggregate_id),
          payload: event.payload,
        });
      }

      await tx.orderEvent.update({
        where: { id: String(event.id) },
        data: { fanoutCompletedAt: new Date() },
      });
      return true;
    });
  }

  private async createMerchantInboxDeliveries(
    tx: Prisma.TransactionClient,
    event: { id: string; tenantId: string; orderId: string; occurredAt: Date },
  ): Promise<void> {
    const order = await tx.order.findFirst({
      where: { id: event.orderId, tenantId: event.tenantId },
      select: { status: true },
    });
    if (!order) {
      throw new Error(`Order event ${event.id} references missing order ${event.orderId}`);
    }
    // Fan-out evaluates actionability at execution time, not only at event
    // creation time. If confirmation or cancellation committed while the
    // worker was down, the order-created event must complete without creating
    // an obsolete merchant call to action.
    if (order.status !== 'pending') return;

    const recipients = await tx.$queryRaw<Array<{ account_id: string }>>`
      SELECT account_id FROM app.order_action_recipients(${event.tenantId})
    `;
    for (const recipient of recipients) {
      for (const [stage, offset] of Object.entries(REMINDER_OFFSETS_MS) as Array<
        [ClaimedDelivery['reminderStage'], number]
      >) {
        const scheduledAt = new Date(event.occurredAt.getTime() + offset);
        await tx.$executeRaw`
          INSERT INTO order_event_deliveries (
            id,
            event_id,
            tenant_id,
            order_id,
            recipient_account_id,
            channel,
            reminder_stage,
            status,
            scheduled_at,
            next_attempt_at,
            attempts,
            max_attempts,
            created_at,
            updated_at
          ) VALUES (
            ${ulid()},
            ${event.id},
            ${event.tenantId},
            ${event.orderId},
            ${recipient.account_id},
            'merchant_inbox',
            ${stage},
            'pending',
            ${scheduledAt},
            ${scheduledAt},
            0,
            ${DEFAULT_MAX_ATTEMPTS},
            NOW(),
            NOW()
          )
          ON CONFLICT ("event_id", "recipient_account_id", "channel", "reminder_stage") DO NOTHING
        `;
      }
    }
  }

  private async suppressObsoletePendingDeliveries(
    tx: Prisma.TransactionClient,
    input: { tenantId: string; orderId: string; payload: unknown },
  ): Promise<void> {
    const payload = input.payload as { newStatus?: unknown } | null;
    if (payload?.newStatus === 'pending') return;
    await tx.$executeRaw`
      UPDATE order_event_deliveries d
      SET status = 'suppressed',
          completed_at = NOW(),
          outcome = 'obsolete_order_status',
          updated_at = NOW()
      FROM order_events e
      WHERE d.event_id = e.id
        AND e.event_type = 'order_created'
        AND d.tenant_id = ${input.tenantId}
        AND d.order_id = ${input.orderId}
        AND d.status = 'pending'
        AND d.completed_at IS NULL
    `;
  }

  async processClaim(
    claim: ClaimedDelivery,
  ): Promise<'delivered' | 'suppressed' | 'retried' | 'dead' | 'fenced'> {
    try {
      return await this.withSystemContext(async () =>
        AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
          const tx = txUnknown as Prisma.TransactionClient;
          const rows = await tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
            SELECT
              d.id,
              d.status,
              d.claim_token,
              (
                SELECT app.is_order_action_recipient(d.tenant_id, d.recipient_account_id)
              ) AS "recipientEligible"
            FROM order_event_deliveries d
            WHERE d.id = ${claim.id}
            FOR UPDATE OF d
          `);
          const row = rows[0];
          if (!row || row.status !== 'claimed' || row.claim_token !== claim.claimToken) {
            throw new ClaimFencedError();
          }

          // Serialize notification visibility with order transitions. Locking
          // the order row until this short transaction commits means a
          // concurrent confirmation either completes first (this delivery is
          // suppressed) or completes after the notification is already
          // visible, never in an ambiguous order.
          const orderRows = await tx.$queryRaw<Array<{ status: string }>>(Prisma.sql`
            SELECT status
            FROM orders
            WHERE id = ${claim.orderId}
              AND tenant_id = ${claim.tenantId}
            FOR UPDATE
          `);
          const recipientEligible = row.recipientEligible === true;
          const orderStatus = typeof orderRows[0]?.status === 'string' ? orderRows[0].status : null;
          const obsolete = claim.eventType === 'order_created' && orderStatus !== 'pending';
          if (!recipientEligible || obsolete) {
            await this.completeClaim(tx, claim, {
              status: 'suppressed',
              outcome: !recipientEligible ? 'recipient_ineligible' : 'obsolete_order_status',
            });
            safeObserve('order_event_worker_metrics', () => {
              this.metrics.incrementCounter('order_event_delivery_suppressed_total', {
                result: !recipientEligible ? 'recipient_ineligible' : 'obsolete_order_status',
              });
            });
            return 'suppressed' as const;
          }

          if (claim.channel !== 'merchant_inbox') {
            throw new Error(`unsupported order event channel ${claim.channel}`);
          }
          await this.inboxWriter.write(tx, {
            tenantId: claim.tenantId,
            recipientAccountId: claim.recipientAccountId,
            orderId: claim.orderId,
            eventId: claim.eventId,
            deliveryId: claim.id,
            reminderStage: claim.reminderStage,
          });
          await this.completeClaim(tx, claim, {
            status: 'delivered',
            outcome: 'inbox_persisted',
          });

          const latencyMs = Math.max(0, Date.now() - claim.eventOccurredAt.getTime());
          safeObserve('order_event_worker_metrics', () => {
            this.metrics.incrementCounter('order_event_delivery_completed_total', {
              result: 'delivered',
            });
            this.metrics.observeLatency('order_event_to_inbox_duration_ms', latencyMs, {
              stage: claim.reminderStage,
            });
          });
          return 'delivered' as const;
        }),
      );
    } catch (error) {
      if (error instanceof ClaimFencedError) return 'fenced';
      return this.recordAttemptFailure(claim, error);
    }
  }

  private async completeClaim(
    tx: Prisma.TransactionClient,
    claim: ClaimedDelivery,
    input: { status: 'delivered' | 'suppressed'; outcome: string },
  ): Promise<void> {
    const completed = await tx.orderEventDelivery.updateMany({
      where: { id: claim.id, status: 'claimed', claimToken: claim.claimToken },
      data: {
        status: input.status,
        outcome: input.outcome,
        completedAt: new Date(),
        updatedAt: new Date(),
      },
    });
    if (completed.count !== 1) throw new ClaimFencedError();
  }

  private async recordAttemptFailure(
    claim: ClaimedDelivery,
    error: unknown,
  ): Promise<'retried' | 'dead' | 'fenced'> {
    const errorRef = orderEventDiagnosticReference(error);
    const dead = claim.attempts >= claim.maxAttempts;
    const nextAttemptAt = new Date(
      Date.now() + computeOrderEventRetryDelayMs(claim.attempts, `${claim.id}:${claim.attempts}`),
    );
    try {
      await this.withSystemContext(async () =>
        AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
          const tx = txUnknown as Prisma.TransactionClient;
          const updated = await tx.orderEventDelivery.updateMany({
            where: { id: claim.id, status: 'claimed', claimToken: claim.claimToken },
            data: {
              status: dead ? 'dead' : 'pending',
              nextAttemptAt: dead ? claim.eventOccurredAt : nextAttemptAt,
              completedAt: dead ? new Date() : null,
              outcome: dead ? 'dead_lettered' : 'transient_failure',
              diagnosticRef: errorRef,
              claimedBy: null,
              claimToken: null,
              claimedAt: null,
              claimExpiresAt: null,
              updatedAt: new Date(),
            },
          });
          if (updated.count !== 1) throw new ClaimFencedError();
        }),
      );
    } catch (failureError) {
      if (failureError instanceof ClaimFencedError) return 'fenced';
      this.logger.warn('Could not record order event delivery failure before lease expiry', {
        deliveryId: claim.id,
        diagnosticRef: orderEventDiagnosticReference(failureError),
      });
      return 'fenced';
    }

    this.logger.warn('Order event delivery attempt failed', {
      deliveryId: claim.id,
      eventId: claim.eventId,
      diagnosticRef: errorRef,
      outcome: dead ? 'dead_lettered' : 'retry_scheduled',
    });
    safeObserve('order_event_worker_metrics', () => {
      this.metrics.incrementCounter('order_event_delivery_failures_total', {
        result: dead ? 'dead' : 'retry',
      });
    });
    return dead ? 'dead' : 'retried';
  }

  /** Marks a worker heartbeat stopped during orderly host shutdown. */
  async markWorkerStopped(workerId: string): Promise<void> {
    await this.withSystemContext(async () =>
      AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        const now = new Date();
        await tx.orderEventWorkerHeartbeat.updateMany({
          where: { workerId },
          data: { stoppedAt: now, heartbeatAt: now, updatedAt: now },
        });
      }),
    );
  }

  private async recordHeartbeat(
    workerId: string,
    input: { scanCompleted: boolean; errorRef?: string },
  ): Promise<void> {
    const now = new Date();
    await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      await tx.orderEventWorkerHeartbeat.upsert({
        where: { workerId },
        create: {
          workerId,
          workerKind: WORKER_KIND,
          version: process.env.RELEASE_VERSION ?? process.env.GIT_SHA ?? null,
          startedAt: now,
          heartbeatAt: now,
          lastScanAt: now,
          completedScans: input.scanCompleted ? 1 : 0,
          lastErrorRef: input.errorRef ?? null,
          updatedAt: now,
        },
        update: {
          version: process.env.RELEASE_VERSION ?? process.env.GIT_SHA ?? null,
          heartbeatAt: now,
          lastScanAt: now,
          completedScans: input.scanCompleted ? { increment: 1 } : undefined,
          lastErrorRef: input.errorRef ?? null,
          stoppedAt: null,
          updatedAt: now,
        },
      });
    });
  }

  private async withSystemContext<T>(operation: () => Promise<T>): Promise<T> {
    const current = AuthContextManager.getContext();
    if (current && 'scope' in current && current.scope === 'system') return operation();
    const context = {
      accountId: 'order-event-delivery-worker',
      scope: 'system',
      identityId: 'order-event-delivery-worker',
      isInternalSystem: true as const,
      systemType: 'cron' as const,
      reason: 'durable order event fanout and delivery',
    };
    return AuthContextManager.withContext(context, operation);
  }
}
