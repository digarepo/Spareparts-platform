import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { ulid } from 'ulid';

import { MetricsHooks, safeObserve } from '../../../infrastructure/observability';
import { AuthContextManager } from '../../../prisma/auth-context.extension';
import { PrismaService } from '../../../prisma/prisma.service';
import { MerchantInboxWriter } from './merchant-inbox-writer';
import { computeChannelScheduledAt, type OperatingHoursWindow } from './opening-hours';
import {
  PushTransportError,
  SmsTransportError,
  createSmsTransport,
  createWebPushTransport,
  readSmsConfig,
  readWebPushConfig,
  type PushTransport,
  type SmsConfig,
  type SmsTransport,
  type WebPushConfig,
} from './notification-transports';
import { computeOrderEventRetryDelayMs } from './retry-policy';

const WORKER_KIND = 'order_event_delivery';

/**
 * Fixed minimal lock-screen copy. Buyer details, item data, and amounts are
 * never included in interruption payloads by construction.
 */
const PUSH_STAGE_COPY = {
  initial: 'New order needs confirmation',
  reminder: 'Reminder: order still needs action',
  escalation: 'Urgent escalation: order still needs action',
} as const;

const SMS_STAGE_COPY = {
  initial: 'LeMekina: new order needs confirmation. Open the merchant dashboard.',
  reminder: 'LeMekina reminder: an order still needs action. Open the merchant dashboard.',
  escalation: 'LeMekina urgent: an order still needs action. Open the merchant dashboard.',
} as const;
const DEFAULT_BATCH_SIZE = 25;
const MAX_BATCH_SIZE = 100;
const DEFAULT_CONCURRENCY = 2;
const MAX_CONCURRENCY = 8;
const DEFAULT_LEASE_MS = 30_000;
const DEFAULT_MAX_ATTEMPTS = 5;

const DEFAULT_REMINDER_OFFSET_MS = 5 * 60_000;
const DEFAULT_ESCALATION_OFFSET_MS = 15 * 60_000;

function boundedOffsetMs(value: string | undefined, fallback: number): number {
  const parsed = value ? Number.parseInt(value, 10) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(6 * 60 * 60_000, parsed);
}

/**
 * Stage offsets in milliseconds from the order event, deployment-configurable
 * with pilot defaults of 5 and 15 minutes. Offsets apply before the
 * opening-hours shift for interruption channels.
 */
export function reminderOffsetsMs(env: Record<string, string | undefined> = process.env): {
  initial: number;
  reminder: number;
  escalation: number;
} {
  return {
    initial: 0,
    reminder: boundedOffsetMs(
      env.ORDER_NOTIFICATION_REMINDER_OFFSET_MS,
      DEFAULT_REMINDER_OFFSET_MS,
    ),
    escalation: boundedOffsetMs(
      env.ORDER_NOTIFICATION_ESCALATION_OFFSET_MS,
      DEFAULT_ESCALATION_OFFSET_MS,
    ),
  };
}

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
  channel: 'merchant_inbox' | 'web_push' | 'sms';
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
    // Channel configuration and transports are optional Nest dependencies:
    // production resolves them from environment defaults, tests inject fakes,
    // and an extracted worker service can wire the same ports without touching
    // the orchestration logic.
    @Optional() private readonly pushConfig: WebPushConfig = readWebPushConfig(),
    @Optional()
    private readonly pushTransport: PushTransport | null = pushConfig.enabled
      ? createWebPushTransport(pushConfig)
      : null,
    @Optional() private readonly smsConfig: SmsConfig = readSmsConfig(),
    @Optional() private readonly smsTransport: SmsTransport | null = createSmsTransport(smsConfig),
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

  /**
   * Fans out up to `limit` unfanned events in independent short transactions.
   *
   * @remarks Per-event failures are isolated: one poisoned or transiently
   * failing event never blocks the remainder of the backlog. Failed events
   * stay unfanned and retry on later passes; the scan position advances past
   * them within this pass because each iteration claims a fresh unresolved
   * event row rather than restarting from the head.
   */
  async fanoutPendingEvents(limit = DEFAULT_BATCH_SIZE): Promise<number> {
    return this.withSystemContext(async () => {
      let completed = 0;
      const bounded = boundedInteger(limit, DEFAULT_BATCH_SIZE, MAX_BATCH_SIZE);
      const failedEventIds = new Set<string>();
      // Each iteration handles one event: success, isolated failure, or scan
      // exhaustion. Bounded strictly so isolation can never loop forever.
      while (completed + failedEventIds.size < bounded) {
        try {
          const fanned = await this.fanoutNextEvent(failedEventIds);
          if (!fanned) break;
          completed += 1;
        } catch (error) {
          const eventId = (error as { fanoutEventId?: string }).fanoutEventId;
          if (!eventId) throw error;
          failedEventIds.add(eventId);
          this.logger.warn('Order event fanout failed for one event; continuing scan', {
            diagnosticRef: orderEventDiagnosticReference(error),
          });
        }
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
          // Lease timestamps are written in the same clock authority that the
          // expiry scans predicate against: the database. Distributed workers
          // cannot rely on synchronized host clocks, and a host clock ahead of
          // the database would reclaim live claims while a host clock behind
          // it would strand expired ones.
          await tx.$executeRaw`
            UPDATE order_event_deliveries
            SET status = 'claimed',
                claimed_by = ${input.workerId},
                claim_token = ${claimToken},
                claimed_at = NOW(),
                claim_expires_at = NOW() + ${leaseMs} * INTERVAL '1 millisecond',
                last_attempt_at = NOW(),
                attempts = attempts + 1,
                updated_at = NOW()
            WHERE id = ${String(row.id)}
          `;
          claimed.push({
            id: String(row.id),
            eventId: String(row.eventId),
            tenantId: String(row.tenantId),
            orderId: String(row.orderId),
            recipientAccountId: String(row.recipientAccountId),
            channel: row.channel as ClaimedDelivery['channel'],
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

  private async fanoutNextEvent(excludeEventIds?: ReadonlySet<string>): Promise<boolean> {
    let selectedEventId: string | null = null;
    const eventId = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        const excluded = excludeEventIds?.size ? [...excludeEventIds] : null;
        const rows = excluded
          ? await tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
              SELECT id, tenant_id, aggregate_id, event_type, payload, occurred_at
              FROM order_events
              WHERE fanout_completed_at IS NULL
                AND id NOT IN (SELECT unnest(${excluded}::text[]))
              ORDER BY occurred_at ASC, id ASC
              LIMIT 1
              FOR UPDATE SKIP LOCKED
            `)
          : await tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
              SELECT id, tenant_id, aggregate_id, event_type, payload, occurred_at
              FROM order_events
              WHERE fanout_completed_at IS NULL
              ORDER BY occurred_at ASC, id ASC
              LIMIT 1
              FOR UPDATE SKIP LOCKED
            `);
        const event = rows[0];
        if (!event) return null;
        selectedEventId = String(event.id);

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

        await tx.$executeRaw`
          UPDATE order_events
          SET fanout_completed_at = NOW()
          WHERE id = ${String(event.id)}
        `;
        return String(event.id);
      },
    ).catch((error: unknown) => {
      // Attach the event identity when the failure happened after selection
      // so the caller can exclude it and keep scanning the rest of the
      // backlog. Selection-time failures carry no identity and propagate.
      if (selectedEventId && typeof error === 'object' && error !== null) {
        (error as { fanoutEventId?: string }).fanoutEventId = selectedEventId;
      }
      throw error;
    });
    return eventId !== null;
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

    const offsets = reminderOffsetsMs();
    const hoursRows = await tx.tenantOperatingHours.findMany({
      where: { tenantId: event.tenantId },
      select: { weekday: true, closed: true, openMinute: true, closeMinute: true },
    });
    const windows: OperatingHoursWindow[] = hoursRows.map((row) => ({
      weekday: row.weekday,
      closed: row.closed,
      openMinute: row.openMinute,
      closeMinute: row.closeMinute,
    }));

    const stages = ['initial', 'reminder', 'escalation'] as const;
    for (const stage of stages) {
      const recipientRows = await tx.$queryRaw<Array<{ account_id: string }>>`
        SELECT account_id FROM app.order_action_recipients_for_stage(${event.tenantId}, ${stage})
      `;
      if (recipientRows.length === 0) continue;

      const preferences = await tx.merchantNotificationPreference.findMany({
        where: { accountId: { in: recipientRows.map((row) => row.account_id) } },
      });
      const preferenceByAccount = new Map(preferences.map((row) => [row.accountId, row]));

      for (const recipient of recipientRows) {
        const preference = preferenceByAccount.get(recipient.account_id);
        const pushEnabled = preference?.pushEnabled ?? true;
        const remindersEnabled = preference?.remindersEnabled ?? true;
        const escalationEnabled = preference?.escalationEnabled ?? true;

        // Stage-level opt-outs: initial operational alerts are never optional
        // because responding to orders is the merchant's core commitment;
        // reminder and escalation interruptions can be muted per account.
        if (stage === 'reminder' && !remindersEnabled) continue;
        if (stage === 'escalation' && !escalationEnabled) continue;

        const offset = offsets[stage];
        const inboxScheduledAt = new Date(event.occurredAt.getTime() + offset);
        const interruptScheduledAt = computeChannelScheduledAt(event.occurredAt, offset, windows);

        const channels: Array<{
          channel: 'merchant_inbox' | 'web_push' | 'sms';
          scheduledAt: Date;
        }> = [{ channel: 'merchant_inbox', scheduledAt: inboxScheduledAt }];
        if (this.pushTransport && pushEnabled) {
          channels.push({ channel: 'web_push', scheduledAt: interruptScheduledAt });
        }
        if (
          stage === 'escalation' &&
          this.smsTransport &&
          (preference?.smsFallbackEnabled ?? false) &&
          preference?.smsPhone
        ) {
          channels.push({ channel: 'sms', scheduledAt: interruptScheduledAt });
        }

        for (const plan of channels) {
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
              ${plan.channel},
              ${stage},
              'pending',
              ${plan.scheduledAt},
              ${plan.scheduledAt},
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
      if (claim.channel === 'merchant_inbox') {
        return await this.processInboxClaim(claim);
      }
      return await this.processInterruptClaim(claim);
    } catch (error) {
      if (error instanceof ClaimFencedError) return 'fenced';
      return this.recordAttemptFailure(claim, error);
    }
  }

  /**
   * Validates one claim inside a short transaction: exact fencing, recipient
   * eligibility, and current order state behind the order row lock.
   *
   * @remarks Returns the suppression outcome when the delivery must complete
   * without sending, or null when the claim is actionable. No network input
   * or output happens inside this transaction.
   */
  private async validateClaimInTransaction(
    tx: Prisma.TransactionClient,
    claim: ClaimedDelivery,
  ): Promise<{ suppressOutcome: string } | null> {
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
      return {
        suppressOutcome: !recipientEligible ? 'recipient_ineligible' : 'obsolete_order_status',
      };
    }
    return null;
  }

  /** Reads the recipient preference row inside the caller's transaction. */
  private async loadPreference(
    tx: Prisma.TransactionClient,
    accountId: string,
  ): Promise<{
    pushEnabled: boolean;
    remindersEnabled: boolean;
    escalationEnabled: boolean;
    smsFallbackEnabled: boolean;
    smsPhone: string | null;
  }> {
    const row = await tx.merchantNotificationPreference.findUnique({
      where: { accountId },
    });
    return {
      pushEnabled: row?.pushEnabled ?? true,
      remindersEnabled: row?.remindersEnabled ?? true,
      escalationEnabled: row?.escalationEnabled ?? true,
      smsFallbackEnabled: row?.smsFallbackEnabled ?? false,
      smsPhone: row?.smsPhone ?? null,
    };
  }

  /** True when the recipient muted this stage's interruptions. */
  private stageMuted(
    stage: ClaimedDelivery['reminderStage'],
    preference: { remindersEnabled: boolean; escalationEnabled: boolean },
  ): boolean {
    if (stage === 'reminder') return !preference.remindersEnabled;
    if (stage === 'escalation') return !preference.escalationEnabled;
    return false;
  }

  private async processInboxClaim(claim: ClaimedDelivery): Promise<'delivered' | 'suppressed'> {
    return this.withSystemContext(async () =>
      AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        const suppression = await this.validateClaimInTransaction(tx, claim);
        const preference = await this.loadPreference(tx, claim.recipientAccountId);
        const outcome =
          suppression?.suppressOutcome ??
          (this.stageMuted(claim.reminderStage, preference) ? 'preference_disabled' : null);

        if (outcome) {
          await this.completeClaim(tx, claim, { status: 'suppressed', outcome });
          safeObserve(
            'order_event_worker_metrics',
            () => {
              this.metrics.incrementCounter('order_event_delivery_suppressed_total', {
                result: outcome,
              });
            },
            this.logger,
          );
          return 'suppressed' as const;
        }

        await this.inboxWriter.write(tx, {
          tenantId: claim.tenantId,
          recipientAccountId: claim.recipientAccountId,
          orderId: claim.orderId,
          eventId: claim.eventId,
          deliveryId: claim.id,
          reminderStage: claim.reminderStage,
        });
        const completedAt = await this.completeClaim(tx, claim, {
          status: 'delivered',
          outcome: 'inbox_persisted',
        });

        // Commit-to-inbox latency is measured inside the database clock
        // domain: completed_at (the transaction timestamp just written)
        // minus occurred_at (also NOW()-written). It approximates the
        // event-commit-to-inbox-commit interval to within transaction
        // duration. A negative value would mean occurred_at postdates the
        // completion transaction start — an anomaly that must surface,
        // not be silently clamped to zero.
        const latencyMs = completedAt.getTime() - claim.eventOccurredAt.getTime();
        if (latencyMs < 0) {
          this.logger.warn('order event inbox latency is negative despite shared clock domain', {
            deliveryId: claim.id,
            eventId: claim.eventId,
            latencyMs,
          });
        }
        safeObserve(
          'order_event_worker_metrics',
          () => {
            this.metrics.incrementCounter('order_event_delivery_completed_total', {
              result: 'delivered',
            });
            if (latencyMs >= 0) {
              this.metrics.observeLatency('order_event_to_inbox_duration_ms', latencyMs, {
                stage: claim.reminderStage,
              });
            }
          },
          this.logger,
        );
        return 'delivered' as const;
      }),
    );
  }

  /**
   * Executes one interruption-channel claim in three phases.
   *
   * @remarks
   * Phase 1 validates and loads routing state in a short transaction that
   * commits before any network activity. Phase 2 performs the network send
   * with no database transaction or row lock held. Phase 3 records outcome
   * evidence and completion in a fenced transaction. A crash between send
   * and completion recovers through lease expiry and may produce a duplicate
   * push or SMS; that remaining duplicate risk is inherent to external
   * channels without provider idempotency and is documented rather than
   * hidden.
   */
  private async processInterruptClaim(claim: ClaimedDelivery): Promise<'delivered' | 'suppressed'> {
    interface PushRoute {
      id: string;
      endpoint: string;
      p256dhKey: string;
      authKey: string;
    }
    const validation = await this.withSystemContext(async () =>
      AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        const suppression = await this.validateClaimInTransaction(tx, claim);
        if (suppression) {
          await this.completeClaim(tx, claim, {
            status: 'suppressed',
            outcome: suppression.suppressOutcome,
          });
          return { kind: 'completed' as const };
        }
        const preference = await this.loadPreference(tx, claim.recipientAccountId);
        if (this.stageMuted(claim.reminderStage, preference)) {
          await this.completeClaim(tx, claim, {
            status: 'suppressed',
            outcome: 'preference_disabled',
          });
          return { kind: 'completed' as const };
        }

        if (claim.channel === 'web_push') {
          if (!preference.pushEnabled) {
            await this.completeClaim(tx, claim, {
              status: 'suppressed',
              outcome: 'preference_disabled',
            });
            return { kind: 'completed' as const };
          }
          const subscriptions = await tx.merchantPushSubscription.findMany({
            where: { accountId: claim.recipientAccountId, disabledAt: null },
            select: { id: true, endpoint: true, p256dhKey: true, authKey: true },
          });
          if (subscriptions.length === 0) {
            await this.completeClaim(tx, claim, {
              status: 'suppressed',
              outcome: 'no_active_subscription',
            });
            return { kind: 'completed' as const };
          }
          return { kind: 'push' as const, routes: subscriptions as PushRoute[] };
        }

        // sms channel
        if (!this.smsTransport || !preference.smsFallbackEnabled || !preference.smsPhone) {
          await this.completeClaim(tx, claim, {
            status: 'suppressed',
            outcome: 'sms_not_configured',
          });
          return { kind: 'completed' as const };
        }
        // The daily-cap window is anchored in the database clock: the
        // completed_at it compares against is NOW()-written.
        const sendsTodayRows = await tx.$queryRaw<Array<{ count: bigint | number }>>(
          Prisma.sql`
            SELECT count(*)::int AS count
            FROM order_event_deliveries
            WHERE tenant_id = ${claim.tenantId}
              AND channel = 'sms'
              AND outcome = 'sms_accepted'
              AND completed_at >= NOW() - INTERVAL '24 hours'
          `,
        );
        const sendsToday = Number(sendsTodayRows[0]?.count ?? 0);
        if (sendsToday >= this.smsConfig.tenantDailyLimit) {
          await this.completeClaim(tx, claim, {
            status: 'suppressed',
            outcome: 'sms_cap_exceeded',
          });
          return { kind: 'completed' as const };
        }
        return { kind: 'sms' as const, phone: preference.smsPhone };
      }),
    );

    if (validation.kind === 'completed') return 'suppressed';

    // Phase 2: network execution without any transaction or lock held.
    if (validation.kind === 'push') {
      return this.executePushSend(claim, validation.routes);
    }
    return this.executeSmsSend(claim, validation.phone);
  }

  private async executePushSend(
    claim: ClaimedDelivery,
    routes: Array<{ id: string; endpoint: string; p256dhKey: string; authKey: string }>,
  ): Promise<'delivered' | 'suppressed'> {
    if (!this.pushTransport) {
      throw new Error('web push transport is not configured');
    }
    const payload = JSON.stringify({
      title: 'LeMekina',
      body: PUSH_STAGE_COPY[claim.reminderStage],
      data: { url: `/orders/${claim.orderId}`, stage: claim.reminderStage },
    });

    const outcomes = await Promise.all(
      routes.map(async (route) => {
        try {
          const result = await this.pushTransport!.send({
            endpoint: route.endpoint,
            p256dh: route.p256dhKey,
            auth: route.authKey,
            payload,
            ttlSeconds: this.pushConfig.ttlSeconds,
            timeoutMs: this.pushConfig.timeoutMs,
          });
          return { route, accepted: true as const, providerRef: result.providerRef };
        } catch (error) {
          if (error instanceof PushTransportError && error.statusCode !== null) {
            const gone = error.statusCode === 404 || error.statusCode === 410;
            const permanent = error.statusCode >= 400 && error.statusCode < 500;
            return {
              route,
              accepted: false as const,
              permanent,
              gone,
              statusCode: error.statusCode,
              diagnosticRef: orderEventDiagnosticReference(error),
            };
          }
          return {
            route,
            accepted: false as const,
            permanent: false,
            gone: false,
            statusCode: null,
            diagnosticRef: orderEventDiagnosticReference(error),
          };
        }
      }),
    );

    const accepted = outcomes.filter((outcome) => outcome.accepted);
    const transient = outcomes.some((outcome) => !outcome.accepted && !outcome.permanent);

    // Phase 3a: subscription invalidation evidence commits independently of
    // the delivery outcome so a transient retry never rewrites device truth.
    await this.withSystemContext(async () =>
      AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        const now = new Date();
        for (const outcome of outcomes) {
          if (!outcome.accepted && outcome.permanent) {
            await tx.merchantPushSubscription.updateMany({
              where: { id: outcome.route.id, disabledAt: null },
              data: {
                disabledAt: now,
                disableReason: outcome.gone ? 'endpoint_gone' : 'endpoint_rejected',
                updatedAt: now,
              },
            });
          }
          if (outcome.accepted) {
            await tx.merchantPushSubscription.updateMany({
              where: { id: outcome.route.id },
              data: { lastUsedAt: now, updatedAt: now },
            });
          }
        }
      }),
    );

    if (transient && accepted.length === 0) {
      throw new Error('push delivery failed transiently for every endpoint');
    }

    // Phase 3b: fenced completion.
    return this.withSystemContext(async () =>
      AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        if (accepted.length > 0) {
          await this.completeClaimWithProviderRef(tx, claim, {
            status: 'delivered',
            outcome: 'push_accepted',
            providerMessageRef: accepted[0]?.providerRef?.slice(0, 200) ?? null,
          });
          safeObserve(
            'order_event_worker_metrics',
            () => {
              this.metrics.incrementCounter('order_event_delivery_completed_total', {
                result: 'push_accepted',
              });
            },
            this.logger,
          );
          return 'delivered' as const;
        }
        await this.completeClaim(tx, claim, {
          status: 'suppressed',
          outcome: 'push_unreachable',
        });
        return 'suppressed' as const;
      }),
    );
  }

  private async executeSmsSend(
    claim: ClaimedDelivery,
    phone: string,
  ): Promise<'delivered' | 'suppressed'> {
    if (!this.smsTransport) {
      throw new Error('sms transport is not configured');
    }
    // Lock-screen-equivalent minimal content: no buyer details, no amounts.
    let result: Awaited<ReturnType<SmsTransport['send']>>;
    try {
      result = await this.smsTransport.send({
        phone,
        message: SMS_STAGE_COPY[claim.reminderStage],
        tenantId: claim.tenantId,
        deliveryId: claim.id,
      });
    } catch (error) {
      // Permanent rejections (misconfiguration, invalid destination) must not
      // burn the retry budget; transient failures propagate to the normal
      // backoff/dead-letter path.
      if (error instanceof SmsTransportError && !error.transient) {
        return this.withSystemContext(async () =>
          AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
            const tx = txUnknown as Prisma.TransactionClient;
            await this.completeClaim(tx, claim, {
              status: 'suppressed',
              outcome: 'sms_rejected',
            });
            return 'suppressed' as const;
          }),
        );
      }
      throw error;
    }

    return this.withSystemContext(async () =>
      AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        // The cost ledger write shares the completion transaction so a
        // recorded send always carries its cost evidence atomically.
        await tx.notificationEvent.create({
          data: {
            id: ulid(),
            channel: 'sms',
            template: `order_alert_${claim.reminderStage}`,
            recipient: phone,
            status: 'accepted',
            providerMessageId: result.providerRef.slice(0, 128),
            correlationId: claim.id.slice(0, 26),
            costAmount: result.costAmount,
            costCurrency: result.costCurrency,
          },
        });
        await this.completeClaimWithProviderRef(tx, claim, {
          status: 'delivered',
          outcome: 'sms_accepted',
          providerMessageRef: result.providerRef.slice(0, 200),
        });
        safeObserve(
          'order_event_worker_metrics',
          () => {
            this.metrics.incrementCounter('order_event_delivery_completed_total', {
              result: 'sms_accepted',
            });
          },
          this.logger,
        );
        return 'delivered' as const;
      }),
    );
  }

  private async completeClaim(
    tx: Prisma.TransactionClient,
    claim: ClaimedDelivery,
    input: { status: 'delivered' | 'suppressed'; outcome: string },
  ): Promise<Date> {
    return this.completeClaimWithProviderRef(tx, claim, {
      ...input,
      providerMessageRef: null,
    });
  }

  private async completeClaimWithProviderRef(
    tx: Prisma.TransactionClient,
    claim: ClaimedDelivery,
    input: {
      status: 'delivered' | 'suppressed';
      outcome: string;
      providerMessageRef: string | null;
    },
  ): Promise<Date> {
    // completed_at is written by the same clock authority that evaluates it:
    // occurred_at is NOW()-written, the 24h latency window predicates on
    // NOW(), and the p95 percentile subtracts occurred_at from completed_at.
    // A host-clock value reintroduces the skew-bound bias the occurred_at
    // correction removed. NOW() (transaction_timestamp) is deliberately
    // chosen over statement_timestamp/clock_timestamp: every predicate in
    // this system evaluates NOW(), so identical semantics keep write and
    // read in the same domain; inside this short completion transaction
    // the three functions differ only by transaction duration.
    const rows = await tx.$queryRaw<Array<{ completed_at: Date }>>(Prisma.sql`
      UPDATE order_event_deliveries
      SET status = ${input.status},
          outcome = ${input.outcome},
          completed_at = NOW(),
          provider_message_ref = ${input.providerMessageRef},
          updated_at = NOW()
      WHERE id = ${claim.id}
        AND status = 'claimed'
        AND claim_token = ${claim.claimToken}
      RETURNING completed_at
    `);
    if (rows.length !== 1) throw new ClaimFencedError();
    return rows[0]!.completed_at;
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
          // completed_at and updated_at use NOW() — the same authority as
          // every scan predicate and the latency metrics. next_attempt_at
          // stays a host-computed soft schedule: retry delays are seconds
          // to minutes, so sub-second clock skew is immaterial there and
          // the value is never compared for correctness beyond due-ness.
          const updated = await tx.$executeRaw`
            UPDATE order_event_deliveries
            SET status = ${dead ? 'dead' : 'pending'},
                next_attempt_at = ${dead ? claim.eventOccurredAt : nextAttemptAt},
                completed_at = CASE WHEN ${dead} THEN NOW() ELSE NULL END,
                outcome = ${dead ? 'dead_lettered' : 'transient_failure'},
                diagnostic_ref = ${errorRef},
                claimed_by = NULL,
                claim_token = NULL,
                claimed_at = NULL,
                claim_expires_at = NULL,
                updated_at = NOW()
            WHERE id = ${claim.id}
              AND status = 'claimed'
              AND claim_token = ${claim.claimToken}
          `;
          if (updated !== 1) throw new ClaimFencedError();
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
