import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AdminOrderCollectionsQuerySchema,
  AdminOrderCollectionsResponseSchema,
  AdminPaymentEventDetailResponseSchema,
  AdminPaymentEventsQuerySchema,
  AdminPaymentEventsResponseSchema,
  AdminPaymentMetricsQuerySchema,
  AdminPaymentMetricsResponseSchema,
  type AdminOrderCollectionsResponse,
  type AdminPaymentEventDetailResponse,
  type AdminPaymentEventsResponse,
  type AdminPaymentMetricsResponse,
  type AdminPaymentMetricsWindow,
} from '@spareparts/contracts/admin';
import { currencyMinorUnits } from '@spareparts/contracts/payments';
import type { PaymentAttempt, PaymentProviderEvent } from '@prisma/client';
import { AuthService } from '../../auth/auth.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../prisma/auth-context.extension';

const EVENT_PAGE_SIZE = 20;

const WINDOW_HOURS: Record<AdminPaymentMetricsWindow, number> = {
  '24h': 24,
  '7d': 168,
  '30d': 720,
};

/**
 * Read-only platform payments observability.
 *
 * @remarks Every response is parsed through the admin contracts before it
 * leaves the service, so fields that were never projected (customer/tenant
 * identifiers, raw provider payloads, provider references, fingerprints)
 * cannot leak even if the underlying queries change.
 */
@Injectable()
export class PaymentsAdminService {
  constructor(
    private readonly authService: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  /** Tier A: aggregate metrics over a bounded trailing window. */
  async metrics(input: unknown, auth: AuthContext): Promise<AdminPaymentMetricsResponse> {
    await this.requirePermission(auth, 'view:payments');
    const parsed = AdminPaymentMetricsQuerySchema.safeParse(input ?? {});
    if (!parsed.success) throw new BadRequestException('Invalid metrics window');
    const window = parsed.data.window;
    const since = new Date(Date.now() - WINDOW_HOURS[window] * 3_600_000);

    const [statusGroups, providerGroups, volumeGroups, eventGroups] = await Promise.all([
      this.prisma.db.payment.groupBy({
        by: ['status'],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
      }),
      this.prisma.db.payment.groupBy({
        by: ['provider'],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
        orderBy: { provider: 'asc' },
      }),
      this.prisma.db.payment.groupBy({
        by: ['currency'],
        where: { createdAt: { gte: since }, status: 'succeeded' },
        _count: { _all: true },
        _sum: { amountMinor: true },
        orderBy: { currency: 'asc' },
      }),
      this.prisma.db.paymentProviderEvent.groupBy({
        by: ['processingStatus'],
        where: { receivedAt: { gte: since } },
        _count: { _all: true },
      }),
    ]);

    return AdminPaymentMetricsResponseSchema.parse({
      generatedAt: new Date().toISOString(),
      window,
      payments: {
        total: statusGroups.reduce((sum, group) => sum + group._count._all, 0),
        byStatus: statusGroups.map((group) => ({
          status: group.status,
          count: group._count._all,
        })),
        byProvider: providerGroups.map((group) => ({
          provider: group.provider,
          count: group._count._all,
        })),
      },
      succeededByCurrency: volumeGroups.map((group) => ({
        currency: group.currency,
        count: group._count._all,
        amount: minorToDecimal(group._sum.amountMinor ?? 0n, group.currency),
      })),
      providerEvents: {
        total: eventGroups.reduce((sum, group) => sum + group._count._all, 0),
        byProcessingStatus: eventGroups.map((group) => ({
          status: group.processingStatus,
          count: group._count._all,
        })),
      },
    });
  }

  /** Tier B: cursor-paginated recent provider events with safe references only. */
  async listEvents(input: unknown, auth: AuthContext): Promise<AdminPaymentEventsResponse> {
    await this.requirePermission(auth, 'view:payment-events');
    const parsed = AdminPaymentEventsQuerySchema.safeParse(input ?? {});
    if (!parsed.success) throw new BadRequestException('Invalid events query');
    const cursor = parsed.data.cursor;
    if (
      cursor &&
      !(await this.prisma.db.paymentProviderEvent.findFirst({ where: { id: cursor } }))
    ) {
      throw new NotFoundException('Events page not found');
    }
    const rows = await this.prisma.db.paymentProviderEvent.findMany({
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take: EVENT_PAGE_SIZE + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const events = rows.slice(0, EVENT_PAGE_SIZE).map(toListItem);
    return AdminPaymentEventsResponseSchema.parse({
      events,
      hasMore: rows.length > EVENT_PAGE_SIZE,
      nextCursor: rows.length > EVENT_PAGE_SIZE ? events.at(-1)!.id : null,
    });
  }

  /** Tier C: single event drilldown with a redacted payment summary. */
  async getEvent(eventId: string, auth: AuthContext): Promise<AdminPaymentEventDetailResponse> {
    await this.requirePermission(auth, 'view:payment-event-detail');
    const row = await this.prisma.db.paymentProviderEvent.findFirst({
      where: { id: eventId },
      include: {
        payment: { include: { attempts: { orderBy: { createdAt: 'asc' }, take: 10 } } },
      },
    });
    if (!row) throw new NotFoundException('Payment event not found');
    return AdminPaymentEventDetailResponseSchema.parse({
      event: {
        ...toListItem(row),
        providerEventDigest: digest(row.providerEventId),
        sessionReference: row.paymentSessionId,
        processingError: row.processingError?.slice(0, 240) ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      },
      payment: row.payment
        ? {
            reference: row.payment.id,
            orderReference: row.payment.orderId,
            status: row.payment.status,
            provider: row.payment.provider,
            currency: row.payment.currency,
            amount: minorToDecimal(row.payment.amountMinor, row.payment.currency),
            createdAt: row.payment.createdAt.toISOString(),
            updatedAt: row.payment.updatedAt.toISOString(),
            attempts: row.payment.attempts.map(toAttemptSummary),
          }
        : null,
    });
  }

  /**
   * COD cash-collection observability (tier B): cursor-paginated recorded
   * and reversed collections. RLS confines reads to platform context; the
   * contract strips customer, tenant, and recorder identifiers.
   */
  async listCollections(input: unknown, auth: AuthContext): Promise<AdminOrderCollectionsResponse> {
    await this.requirePermission(auth, 'view:payment-events');
    const parsed = AdminOrderCollectionsQuerySchema.safeParse(input ?? {});
    if (!parsed.success) throw new BadRequestException('Invalid collections query');
    const cursor = parsed.data.cursor;
    if (
      cursor &&
      !(await this.prisma.db.orderPaymentCollection.findFirst({ where: { id: cursor } }))
    ) {
      throw new NotFoundException('Collections page not found');
    }
    const rows = await this.prisma.db.orderPaymentCollection.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: EVENT_PAGE_SIZE + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const collections = rows.slice(0, EVENT_PAGE_SIZE).map((row) => ({
      id: row.id,
      orderReference: row.orderId,
      status: row.status,
      currency: row.currency,
      expectedAmount: minorToDecimal(row.expectedAmountMinor, row.currency),
      collectedAmount: minorToDecimal(row.collectedAmountMinor, row.currency),
      collectedAt: row.collectedAt.toISOString(),
      receiptReference: row.receiptReference,
      recordedAt: row.createdAt.toISOString(),
      reversedAt: row.reversedAt?.toISOString() ?? null,
      reversalReason: row.reversalReason?.slice(0, 240) ?? null,
    }));
    return AdminOrderCollectionsResponseSchema.parse({
      collections,
      hasMore: rows.length > EVENT_PAGE_SIZE,
      nextCursor: rows.length > EVENT_PAGE_SIZE ? collections.at(-1)!.id : null,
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

type ProviderEventRow = Pick<
  PaymentProviderEvent,
  | 'id'
  | 'provider'
  | 'eventType'
  | 'occurredAt'
  | 'receivedAt'
  | 'processingStatus'
  | 'paymentId'
  | 'paymentAttemptId'
>;

function toListItem(row: ProviderEventRow) {
  return {
    id: row.id,
    provider: row.provider,
    eventType: row.eventType,
    occurredAt: row.occurredAt.toISOString(),
    receivedAt: row.receivedAt.toISOString(),
    processingStatus: row.processingStatus,
    paymentReference: row.paymentId,
    attemptReference: row.paymentAttemptId,
  };
}

function toAttemptSummary(attempt: PaymentAttempt) {
  return {
    reference: attempt.id,
    status: attempt.status,
    failureReason: attempt.failureReason?.slice(0, 200) ?? null,
    providerIntentDigest: attempt.providerIntentId ? digest(attempt.providerIntentId) : null,
    providerPaymentDigest: attempt.providerPaymentId ? digest(attempt.providerPaymentId) : null,
    createdAt: attempt.createdAt.toISOString(),
    completedAt: attempt.completedAt?.toISOString() ?? null,
  };
}

/** Truncated SHA-256 digest for correlating provider artifacts safely. */
function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

/** Exact minor-unit to major-unit decimal string conversion. */
function minorToDecimal(minor: bigint, currency: string): string {
  let exponent: number;
  try {
    exponent = currencyMinorUnits(currency);
  } catch {
    exponent = 2;
  }
  const divisor = 10n ** BigInt(exponent);
  const whole = minor / divisor;
  const fraction = (minor % divisor).toString().padStart(exponent, '0');
  return `${whole}.${fraction}`;
}
