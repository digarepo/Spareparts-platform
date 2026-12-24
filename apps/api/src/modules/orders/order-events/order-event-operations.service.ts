import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  OrderEventDeadLettersQuerySchema,
  OrderEventDeadLettersResponseSchema,
  OrderEventDeliveryMetricsResponseSchema,
  OrderEventReplayRequestSchema,
  OrderEventReplayResponseSchema,
  type OrderEventDeadLettersResponse,
  type OrderEventDeliveryMetricsResponse,
  type OrderEventReplayResponse,
} from '@spareparts/contracts/checkout';
import { CorrelationIdSchema } from '@spareparts/contracts';
import { ulid } from 'ulid';
import { z } from 'zod';

import { AuthService } from '../../../auth/auth.service';
import type { AuthContext } from '../../../prisma/auth-context.extension';
import { AuthContextManager } from '../../../prisma/auth-context.extension';
import { PrismaService } from '../../../prisma/prisma.service';

const DEAD_LETTER_PAGE_SIZE = 20;
const LATENCY_WINDOW_HOURS = 24;
const DeliveryIdSchema = z.string().ulid();

/**
 * Platform operational boundary for durable order-event delivery.
 *
 * Responses are contract-parsed and deliberately contain internal references
 * and sanitized diagnostic hashes only. Replay is a governed correction: the
 * delivery reset and append-only audit event share one transaction.
 */
@Injectable()
export class OrderEventOperationsService {
  constructor(
    private readonly authService: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  /** Returns database-derived operational metrics in one consistent read transaction. */
  async metrics(auth: AuthContext): Promise<OrderEventDeliveryMetricsResponse> {
    await this.requirePermission(auth, 'view:order-event-operations');
    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const metricRows = await tx.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
        SELECT
          (
            SELECT COUNT(*)
            FROM order_event_deliveries
            WHERE completed_at IS NULL
              AND next_attempt_at <= NOW()
          ) AS backlogdepth,
          COALESCE((
            SELECT EXTRACT(EPOCH FROM (NOW() - MIN(next_attempt_at)))
            FROM order_event_deliveries
            WHERE completed_at IS NULL
              AND next_attempt_at <= NOW()
          ), 0) AS oldestdueageseconds,
          (
            SELECT COUNT(*)
            FROM order_event_deliveries
            WHERE status = 'dead'
          ) AS deadletters,
          COALESCE((
            SELECT SUM(GREATEST(attempts - 1, 0))
            FROM order_event_deliveries
            WHERE completed_at IS NULL
          ), 0) AS retries,
          latency.samples,
          latency.p95seconds
        FROM (
          SELECT
            COUNT(*) AS samples,
            percentile_cont(0.95) WITHIN GROUP (
              ORDER BY EXTRACT(EPOCH FROM (d.completed_at - e.occurred_at))
            ) AS p95seconds
          FROM order_event_deliveries d
          JOIN order_events e ON e.id = d.event_id
          WHERE d.channel = 'merchant_inbox'
            AND d.reminder_stage = 'initial'
            AND d.status = 'delivered'
            AND d.completed_at >= NOW() - make_interval(hours => ${LATENCY_WINDOW_HOURS})
        ) latency
      `);
      const metrics = metricRows[0] ?? {};
      return OrderEventDeliveryMetricsResponseSchema.parse({
        backlogDepth: numberValue(metrics['backlogdepth']),
        oldestDueAgeSeconds: numberValue(metrics['oldestdueageseconds']),
        deadLetters: numberValue(metrics['deadletters']),
        retries: numberValue(metrics['retries']),
        latencyWindowHours: LATENCY_WINDOW_HOURS,
        eventToInbox: {
          samples: numberValue(metrics['samples']),
          p95Seconds:
            metrics['p95seconds'] === null || metrics['p95seconds'] === undefined
              ? null
              : numberValue(metrics['p95seconds']),
        },
        generatedAt: new Date().toISOString(),
      });
    });
  }

  /** Lists dead letters with internal references only, newest first and capped per page. */
  async listDeadLetters(input: unknown, auth: AuthContext): Promise<OrderEventDeadLettersResponse> {
    await this.requirePermission(auth, 'view:order-event-operations');
    const parsed = OrderEventDeadLettersQuerySchema.safeParse(input ?? {});
    if (!parsed.success) throw new BadRequestException('Invalid dead-letter query');
    const cursor = parsed.data.cursor;

    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      if (
        cursor &&
        !(await tx.orderEventDelivery.findFirst({ where: { id: cursor, status: 'dead' } }))
      ) {
        throw new NotFoundException('Dead-letter page not found');
      }
      const rows = await tx.orderEventDelivery.findMany({
        where: { status: 'dead' },
        orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
        take: DEAD_LETTER_PAGE_SIZE + 1,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: {
          id: true,
          eventId: true,
          tenantId: true,
          orderId: true,
          channel: true,
          reminderStage: true,
          attempts: true,
          maxAttempts: true,
          outcome: true,
          diagnosticRef: true,
          providerMessageRef: true,
          completedAt: true,
        },
      });
      const page = rows.slice(0, DEAD_LETTER_PAGE_SIZE);
      return OrderEventDeadLettersResponseSchema.parse({
        items: page.map((row) => ({
          id: row.id,
          eventId: row.eventId,
          tenantId: row.tenantId,
          orderId: row.orderId,
          channel: row.channel,
          reminderStage: row.reminderStage,
          attempts: row.attempts,
          maxAttempts: row.maxAttempts,
          outcome: row.outcome ?? 'dead_lettered',
          diagnosticRef: row.diagnosticRef,
          providerMessageRef: row.providerMessageRef,
          deadAt: row.completedAt?.toISOString(),
        })),
        hasMore: rows.length > DEAD_LETTER_PAGE_SIZE,
        nextCursor: rows.length > DEAD_LETTER_PAGE_SIZE ? (page.at(-1)?.id ?? null) : null,
      });
    });
  }

  /** Reopens one dead letter and appends the operator audit fact atomically. */
  async replay(
    deliveryIdInput: string,
    input: unknown,
    auth: AuthContext,
    requestContext: { correlationId: string },
  ): Promise<OrderEventReplayResponse> {
    await this.requirePermission(auth, 'act:order-event-replay');
    if (!DeliveryIdSchema.safeParse(deliveryIdInput).success) {
      throw new BadRequestException('Invalid delivery reference');
    }
    const parsed = OrderEventReplayRequestSchema.safeParse(input ?? {});
    if (!parsed.success) throw new BadRequestException('Invalid replay request');
    if (!CorrelationIdSchema.safeParse(requestContext.correlationId).success) {
      throw new BadRequestException('Invalid correlation reference');
    }
    const deliveryId = deliveryIdInput;
    const auditEventId = ulid();
    const now = new Date();

    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const row = await tx.orderEventDelivery.findFirst({
        where: { id: deliveryId },
        select: {
          id: true,
          eventId: true,
          tenantId: true,
          orderId: true,
          channel: true,
          reminderStage: true,
          status: true,
        },
      });
      if (!row) throw new NotFoundException('Order event delivery not found');
      if (row.status !== 'dead') {
        throw new ConflictException('Only dead-letter deliveries can be replayed');
      }

      const reopened = await tx.orderEventDelivery.updateMany({
        where: { id: deliveryId, status: 'dead' },
        data: {
          status: 'pending',
          attempts: 0,
          completedAt: null,
          outcome: null,
          claimedBy: null,
          claimToken: null,
          claimedAt: null,
          claimExpiresAt: null,
          lastAttemptAt: null,
          updatedAt: now,
        },
      });
      if (reopened.count !== 1) {
        throw new ConflictException('Delivery state changed concurrently; replay not applied');
      }

      await tx.platformAuditEvent.create({
        data: {
          id: auditEventId,
          actorAccountId: auth.accountId,
          action: 'order_event_delivery_replay',
          outcome: 'succeeded',
          entityType: 'order_event_delivery',
          entityId: deliveryId,
          detail: {
            deliveryId,
            eventId: row.eventId,
            tenantId: row.tenantId,
            orderId: row.orderId,
            channel: row.channel,
            reminderStage: row.reminderStage,
          },
          reason: parsed.data.reason,
          correlationId: requestContext.correlationId,
        },
      });

      return OrderEventReplayResponseSchema.parse({
        deliveryId,
        status: 'pending',
        auditEventId,
        correlationId: requestContext.correlationId,
      });
    });
  }

  private async requirePermission(auth: AuthContext, permission: string): Promise<void> {
    if (auth.scope !== 'platform') throw new ForbiddenException('Platform context is required');
    const authorization = await this.authService.getAuthorizationContext(auth.accountId);
    if (!authorization.permissions.includes(permission)) {
      throw new ForbiddenException(`The ${permission} permission is required`);
    }
  }
}

function numberValue(value: unknown): number {
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object' && 'toString' in value) return Number(value.toString());
  return Number(value ?? 0);
}
