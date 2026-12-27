import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';

const ACTIVE_PAYMENT_STATUSES = ['pending', 'processing', 'authorized', 'held'] as const;

type PaymentWithAttempts = Prisma.PaymentGetPayload<{
  include: { attempts: { orderBy: { createdAt: 'desc' } } };
}>;

type PaymentSessionWithRelations = Prisma.PaymentSessionGetPayload<{
  include: {
    orders: true;
    splits: true;
    payments: { include: { attempts: { orderBy: { createdAt: 'desc' } } } };
    escrowControls: true;
  };
}>;

type EscrowControlRecord = Prisma.PaymentEscrowControlGetPayload<object>;

export interface CreatePaymentAttemptRecord {
  orderId: string;
  tenantId: string;
  customerId: string;
  amountMinor: number;
  currency: string;
  provider: string;
  method: string;
  idempotencyKey: string;
  requestFingerprint: string;
  metadata?: Record<string, unknown>;
}

/**
 * Payment persistence boundary.
 *
 * @remarks Customer/tenant reads execute under the caller's RLS context.
 * Financial writes are system-mediated inside explicit transactions after the
 * service has validated authority. This preserves the rule that customers can
 * initiate payment intent but cannot directly mutate financial records.
 */
@Injectable()
export class PaymentRepository {
  constructor(private readonly prismaService: PrismaService) {}

  private get prisma(): PrismaClient {
    return this.prismaService.db;
  }

  /** Finds the active payment for one tenant obligation, when present. */
  async findActivePayment(
    orderId: string,
    tenantId: string,
    customerId: string,
  ): Promise<PaymentWithAttempts | null> {
    return this.prisma.payment.findFirst({
      where: {
        orderId,
        tenantId,
        customerId,
        status: { in: [...ACTIVE_PAYMENT_STATUSES] },
      },
      include: { attempts: { orderBy: { createdAt: 'desc' } } },
    });
  }

  /** Finds any successful payment for the obligation. */
  async findSucceededPayment(
    orderId: string,
    tenantId: string,
    customerId: string,
  ): Promise<PaymentWithAttempts | null> {
    return this.prisma.payment.findFirst({
      where: { orderId, tenantId, customerId, status: 'succeeded' },
      include: { attempts: { orderBy: { createdAt: 'desc' } } },
    });
  }

  /** Finds a customer-owned attempt replay by order and idempotency key. */
  async findAttemptByIdempotencyKey(
    customerId: string,
    orderId: string,
    key: string,
  ): Promise<Prisma.PaymentAttemptGetPayload<{ include: { payment: true } }> | null> {
    return this.prisma.paymentAttempt.findFirst({
      where: {
        idempotencyKey: key,
        payment: { customerId, orderId },
      },
      include: { payment: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Finds a payment with attempts by id under the current RLS context. */
  async findById(id: string): Promise<PaymentWithAttempts | null> {
    return this.prisma.payment.findUnique({
      where: { id },
      include: { attempts: { orderBy: { createdAt: 'desc' } } },
    });
  }

  /** Lists payments for an order under the current RLS context. */
  async findByOrderId(orderId: string): Promise<PaymentWithAttempts[]> {
    return this.prisma.payment.findMany({
      where: { orderId },
      include: { attempts: { orderBy: { createdAt: 'desc' } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Paginated tenant payment outcomes list under the current tenant RLS context. */
  async listTenantPaymentsPaginated(
    tenantId: string,
    options: { status?: string; search?: string; page: number; limit: number },
  ): Promise<{
    rows: PaymentWithAttempts[];
    total: number;
    paymentCountByOrder: Map<string, number>;
  }> {
    const where: Record<string, unknown> = { tenantId };
    if (options.status) where.status = options.status;
    if (options.search) {
      where.OR = [
        { id: { contains: options.search, mode: 'insensitive' } },
        { orderId: { contains: options.search, mode: 'insensitive' } },
      ];
    }
    // Page contents and total read inside one RLS transaction so both come
    // from a single consistent snapshot under the caller's actor context.
    const [rows, total, siblingCounts] = await AuthContextManager.withRlsTransaction(
      this.prisma,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        // Sequential within the transaction: interactive transactions ride
        // one connection, and concurrent dispatch trips the pg driver's
        // single-query-at-a-time contract.
        const rows = await tx.payment.findMany({
          where,
          include: { attempts: { orderBy: { createdAt: 'desc' } } },
          orderBy: { createdAt: 'desc' },
          skip: (options.page - 1) * options.limit,
          take: options.limit,
        });
        const total = await tx.payment.count({ where });
        // Sibling detection: payment rows per order for the page's orders,
        // inside the same snapshot. More than one means the order has
        // repeated payment episodes, which the presentation distinguishes.
        const orderIds = [...new Set(rows.map((row) => row.orderId))];
        const siblingCounts = orderIds.length
          ? await tx.payment.groupBy({
              by: ['orderId'],
              where: { orderId: { in: orderIds } },
              _count: { _all: true },
            })
          : [];
        return [rows, total, siblingCounts] as const;
      },
    );
    return {
      rows: rows as PaymentWithAttempts[],
      total,
      paymentCountByOrder: new Map(
        (siblingCounts as Array<{ orderId: string; _count: { _all: number } }>).map((entry) => [
          entry.orderId,
          entry._count._all,
        ]),
      ),
    };
  }

  /** Aggregated tenant payment outcome counts under the current tenant RLS context. */
  /**
   * Per-order payment rows for outcome derivation.
   *
   * @remarks
   * Outcome buckets count orders, not payment rows: an order whose customer
   * retried after a failure still has one payment outcome. Rows are light
   * projections inside one consistent snapshot; derivation lives in the
   * service. Payment-row volume per tenant is operationally bounded; if it
   * ever grows unbounded this projection needs a SQL rollup instead.
   */
  async summarizeTenantPaymentOutcomes(tenantId: string): Promise<{
    orderPayments: Array<{ orderId: string; status: string }>;
    failureReasons: Array<{ reason: string; count: number }>;
  }> {
    const { orderPayments, failures } = await AuthContextManager.withRlsTransaction(
      this.prisma,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        // Sequential within the transaction: interactive transactions ride
        // one connection, and concurrent dispatch trips the pg driver's
        // single-query-at-a-time contract.
        const txOrderPayments = await tx.payment.findMany({
          where: { tenantId },
          select: { orderId: true, status: true },
        });
        const txFailures = await tx.paymentAttempt.groupBy({
          by: ['failureReason'],
          where: { status: 'failed', failureReason: { not: null }, payment: { tenantId } },
          _count: { _all: true },
        });
        return { orderPayments: txOrderPayments, failures: txFailures };
      },
    );
    return {
      orderPayments,
      failureReasons: failures
        .map((row) => ({ reason: row.failureReason as string, count: row._count._all }))
        .sort((left, right) => right.count - left.count)
        .slice(0, 20),
    };
  }

  /** Creates a payment and first attempt atomically as system-mediated truth. */
  async createInitiatedPayment(data: CreatePaymentAttemptRecord): Promise<PaymentWithAttempts> {
    return this.withSystemTransaction(async (tx) => {
      const paymentId = ulid();
      const attemptId = ulid();
      await tx.payment.create({
        data: {
          id: paymentId,
          orderId: data.orderId,
          tenantId: data.tenantId,
          customerId: data.customerId,
          currency: data.currency,
          amountMinor: BigInt(data.amountMinor),
          status: 'pending',
          provider: data.provider,
          metadata: {
            ...(data.metadata ?? {}),
            method: data.method,
            initiatedByCustomerId: data.customerId,
          },
        },
      });
      await tx.paymentAttempt.create({
        data: {
          id: attemptId,
          paymentId,
          provider: data.provider,
          idempotencyKey: data.idempotencyKey,
          status: 'initiated',
          providerPayload: {
            method: data.method,
            requestFingerprint: data.requestFingerprint,
          },
        },
      });
      return tx.payment.findUniqueOrThrow({
        where: { id: paymentId },
        include: { attempts: { orderBy: { createdAt: 'desc' } } },
      });
    });
  }

  /** Records successful provider initiation without interpreting provider data. */
  async completeProviderInitiation(input: {
    paymentId: string;
    paymentAttemptId: string;
    providerIntentId?: string;
    providerPaymentId?: string;
    clientAction: Record<string, unknown>;
    providerPayload?: Record<string, unknown>;
    requestFingerprint?: string;
  }): Promise<PaymentWithAttempts> {
    return this.withSystemTransaction(async (tx) => {
      await tx.payment.update({
        where: { id: input.paymentId },
        data: { status: 'processing' },
      });
      await tx.paymentAttempt.update({
        where: { id: input.paymentAttemptId },
        data: {
          status: 'processing',
          providerIntentId: input.providerIntentId,
          providerPaymentId: input.providerPaymentId,
          providerPayload: {
            ...(input.providerPayload ?? {}),
            ...(input.requestFingerprint ? { requestFingerprint: input.requestFingerprint } : {}),
            clientAction: input.clientAction,
          } as Prisma.InputJsonValue,
        },
      });
      return tx.payment.findUniqueOrThrow({
        where: { id: input.paymentId },
        include: { attempts: { orderBy: { createdAt: 'desc' } } },
      });
    });
  }

  /** Marks an initiation as definitively failed before a provider reference exists. */
  async markInitiationFailed(
    paymentId: string,
    paymentAttemptId: string,
    reason: string,
  ): Promise<PaymentWithAttempts> {
    return this.withSystemTransaction(async (tx) => {
      await tx.payment.update({ where: { id: paymentId }, data: { status: 'failed' } });
      await tx.paymentAttempt.update({
        where: { id: paymentAttemptId },
        data: {
          status: 'failed',
          failureReason: reason.slice(0, 500),
          completedAt: new Date(),
        },
      });
      return tx.payment.findUniqueOrThrow({
        where: { id: paymentId },
        include: { attempts: { orderBy: { createdAt: 'desc' } } },
      });
    });
  }

  /** Finds a customer-owned payment session replay by idempotency key. */
  async findSessionByIdempotencyKey(
    customerId: string,
    key: string,
  ): Promise<PaymentSessionWithRelations | null> {
    return this.prisma.paymentSession.findFirst({
      where: { customerId, idempotencyKey: key },
      include: {
        orders: true,
        splits: true,
        payments: { include: { attempts: { orderBy: { createdAt: 'desc' } } } },
        escrowControls: true,
      },
    });
  }

  /** Finds a payment session under the current RLS context. */
  async findSessionById(id: string): Promise<PaymentSessionWithRelations | null> {
    return this.prisma.paymentSession.findUnique({
      where: { id },
      include: {
        orders: true,
        splits: true,
        payments: { include: { attempts: { orderBy: { createdAt: 'desc' } } } },
        escrowControls: true,
      },
    });
  }

  /** Lists sessions covering one order under the current RLS context. */
  async findSessionsByOrderId(orderId: string): Promise<PaymentSessionWithRelations[]> {
    return this.prisma.paymentSession.findMany({
      where: { orders: { some: { orderId } } },
      include: {
        orders: true,
        splits: true,
        payments: { include: { attempts: { orderBy: { createdAt: 'desc' } } } },
        escrowControls: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Creates a payment session, immutable splits, and obligation payment rows atomically. */
  async createInitiatedSession(data: {
    customerId: string;
    currency: string;
    totalAmountMinor: number;
    provider: string;
    method: string;
    idempotencyKey: string;
    requestFingerprint: string;
    metadata?: Record<string, unknown>;
    obligations: Array<{
      orderId: string;
      tenantId: string;
      amountMinor: number;
    }>;
  }): Promise<PaymentSessionWithRelations> {
    return this.withSystemTransaction(async (tx) => {
      const paymentSessionId = ulid();
      await tx.paymentSession.create({
        data: {
          id: paymentSessionId,
          customerId: data.customerId,
          currency: data.currency,
          totalAmountMinor: BigInt(data.totalAmountMinor),
          status: 'pending',
          provider: data.provider,
          idempotencyKey: data.idempotencyKey,
          requestFingerprint: data.requestFingerprint,
          metadata: {
            ...(data.metadata ?? {}),
            method: data.method,
            initiatedByCustomerId: data.customerId,
          },
        },
      });
      await tx.paymentSessionOrder.createMany({
        data: data.obligations.map((obligation) => ({
          paymentSessionId,
          orderId: obligation.orderId,
        })),
      });
      const splitRows = data.obligations.map((obligation) => ({
        id: ulid(),
        paymentSessionId,
        orderId: obligation.orderId,
        tenantId: obligation.tenantId,
        amountMinor: BigInt(obligation.amountMinor),
        currency: data.currency,
      }));
      await tx.paymentSessionSplit.createMany({ data: splitRows });
      await tx.payment.createMany({
        data: data.obligations.map((obligation) => ({
          id: ulid(),
          orderId: obligation.orderId,
          tenantId: obligation.tenantId,
          customerId: data.customerId,
          currency: data.currency,
          amountMinor: BigInt(obligation.amountMinor),
          status: 'pending',
          provider: data.provider,
          paymentSessionId,
          metadata: {
            method: data.method,
            paymentSessionId,
            obligationAllocation: true,
          },
        })),
      });
      return tx.paymentSession.findUniqueOrThrow({
        where: { id: paymentSessionId },
        include: {
          orders: true,
          splits: true,
          payments: { include: { attempts: { orderBy: { createdAt: 'desc' } } } },
          escrowControls: true,
        },
      });
    });
  }

  /** Records successful provider initiation for one payment session. */
  async completeProviderSessionInitiation(input: {
    paymentSessionId: string;
    providerSessionReference?: string;
    clientAction: Record<string, unknown>;
    providerPayload?: Record<string, unknown>;
  }): Promise<PaymentSessionWithRelations> {
    return this.withSystemTransaction(async (tx) => {
      await tx.paymentSession.update({
        where: { id: input.paymentSessionId },
        data: {
          status: 'processing',
          providerSessionReference: input.providerSessionReference,
          providerPayload: {
            ...(input.providerPayload ?? {}),
            clientAction: input.clientAction,
          } as Prisma.InputJsonValue,
        },
      });
      await tx.payment.updateMany({
        where: { paymentSessionId: input.paymentSessionId },
        data: { status: 'processing' },
      });
      return tx.paymentSession.findUniqueOrThrow({
        where: { id: input.paymentSessionId },
        include: {
          orders: true,
          splits: true,
          payments: { include: { attempts: { orderBy: { createdAt: 'desc' } } } },
          escrowControls: true,
        },
      });
    });
  }

  /** Marks a pre-reference provider session initiation as definitively failed. */
  async markSessionInitiationFailed(
    paymentSessionId: string,
    reason: string,
  ): Promise<PaymentSessionWithRelations> {
    return this.withSystemTransaction(async (tx) => {
      await tx.paymentSession.update({
        where: { id: paymentSessionId },
        data: { status: 'failed', failureReason: reason.slice(0, 500) },
      });
      await tx.payment.updateMany({
        where: { paymentSessionId },
        data: { status: 'failed' },
      });
      return tx.paymentSession.findUniqueOrThrow({
        where: { id: paymentSessionId },
        include: {
          orders: true,
          splits: true,
          payments: { include: { attempts: { orderBy: { createdAt: 'desc' } } } },
          escrowControls: true,
        },
      });
    });
  }

  /** Finds a session for webhook mapping by internal id or opaque provider reference. */
  async findSessionForWebhook(input: {
    paymentSessionId?: string;
    provider: string;
    providerReference?: string;
  }): Promise<PaymentSessionWithRelations | null> {
    if (!input.paymentSessionId && !input.providerReference) return null;
    return this.withSystemTransaction((tx) =>
      tx.paymentSession.findFirst({
        where: {
          provider: input.provider,
          ...(input.paymentSessionId ? { id: input.paymentSessionId } : {}),
          ...(input.providerReference ? { providerSessionReference: input.providerReference } : {}),
        },
        include: {
          orders: true,
          splits: true,
          payments: { include: { attempts: { orderBy: { createdAt: 'desc' } } } },
          escrowControls: true,
        },
      }),
    );
  }

  /** Applies a validated session webhook transition and creates escrow controls on success. */
  async applySessionProviderEventTransition(input: {
    eventId?: string;
    paymentSessionId: string;
    paymentStatus: string;
    failureReason?: string;
    processingError?: string;
  }): Promise<void> {
    await this.withSystemTransaction(async (tx) => {
      const session = await tx.paymentSession.findUniqueOrThrow({
        where: { id: input.paymentSessionId },
        include: { splits: true },
      });
      await tx.paymentSession.update({
        where: { id: input.paymentSessionId },
        data: {
          status: input.paymentStatus,
          failureReason: input.failureReason ?? null,
        },
      });
      await tx.payment.updateMany({
        where: { paymentSessionId: input.paymentSessionId },
        data: { status: input.paymentStatus },
      });
      if (input.paymentStatus === 'succeeded') {
        await tx.paymentEscrowControl.createMany({
          data: session.splits.map((split) => ({
            id: ulid(),
            paymentSessionId: input.paymentSessionId,
            paymentSplitId: split.id,
            tenantId: split.tenantId,
            amountMinor: split.amountMinor,
            currency: split.currency,
            status: 'in_escrow',
          })),
          skipDuplicates: true,
        });
      }
      if (input.eventId) {
        await tx.paymentProviderEvent.update({
          where: { id: input.eventId },
          data: {
            processingStatus: input.processingError ? 'failed' : 'processed',
            processingError: input.processingError,
          },
        });
      }
    });
  }

  /** Finds one escrow control under the current RLS context. */
  async findEscrowById(id: string): Promise<EscrowControlRecord | null> {
    return this.prisma.paymentEscrowControl.findUnique({ where: { id } });
  }

  /** Finds one escrow control through the system-mediated write boundary. */
  async findEscrowByIdSystem(id: string): Promise<EscrowControlRecord | null> {
    return this.withSystemTransaction((tx) =>
      tx.paymentEscrowControl.findUnique({ where: { id } }),
    );
  }

  /** Finds the latest escrow control associated with one tenant-scoped order. */
  async findEscrowByOrderIdSystem(orderId: string): Promise<EscrowControlRecord | null> {
    return this.withSystemTransaction((tx) =>
      tx.paymentEscrowControl.findFirst({
        where: { paymentSplit: { orderId } },
        orderBy: { createdAt: 'desc' },
      }),
    );
  }

  /** Finds unresolved escrow controls whose orders have immutable buyer receipt confirmations. */
  async findReceiptConfirmedEscrowsAwaitingRelease(input: { limit: number }): Promise<
    Array<{
      id: string;
      paymentSplit: {
        orderId: string;
        order: { buyerReceiptConfirmation: { id: string } | null };
      };
    }>
  > {
    return this.withSystemTransaction((tx) =>
      tx.paymentEscrowControl.findMany({
        where: {
          status: { in: ['held', 'in_escrow'] },
          paymentSplit: { order: { buyerReceiptConfirmation: { isNot: null } } },
        },
        select: {
          id: true,
          paymentSplit: {
            select: {
              orderId: true,
              order: { select: { buyerReceiptConfirmation: { select: { id: true } } } },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
        take: input.limit,
      }),
    );
  }

  /** Lists bounded durable coverage projections under the current RLS context. */
  async listCoverageProjections(input: {
    tenantId?: string;
    coverageStatus?: string;
    limit: number;
  }) {
    return this.prisma.paymentCoverageProjection.findMany({
      where: {
        ...(input.tenantId ? { tenantId: input.tenantId } : {}),
        ...(input.coverageStatus ? { coverageStatus: input.coverageStatus } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      take: input.limit,
    });
  }

  /** Reads order and payment facts for coverage reconciliation through the system boundary. */
  async findCoverageFactsSystem(orderId: string): Promise<{
    order: {
      id: string;
      tenantId: string;
      totalAmount: string;
      currency: string;
    } | null;
    payments: Array<{
      id: string;
      status: string;
      amountMinor: bigint;
      currency: string;
    }>;
  }> {
    return this.withSystemTransaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        select: { id: true, tenantId: true, totalAmount: true, currency: true },
      });
      const payments = await tx.payment.findMany({
        where: { orderId },
        select: { id: true, status: true, amountMinor: true, currency: true },
        orderBy: { createdAt: 'asc' },
      });
      return { order, payments };
    });
  }

  /** Lists escrow controls for a session under the current RLS context. */
  async findEscrowBySessionId(paymentSessionId: string): Promise<EscrowControlRecord[]> {
    return this.prisma.paymentEscrowControl.findMany({
      where: { paymentSessionId },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Finds order obligations whose durable coverage projection is missing or older than payment facts. */
  async findOrdersRequiringCoverageProjection(input: {
    limit: number;
    provider?: string;
  }): Promise<Array<{ orderId: string }>> {
    return this.withSystemTransaction(async (tx) => {
      const providerFilter = input.provider
        ? Prisma.sql`AND p.provider = ${input.provider}`
        : Prisma.empty;
      return tx.$queryRaw<Array<{ orderId: string }>>(Prisma.sql`
        SELECT p.order_id AS "orderId"
        FROM payments p
        LEFT JOIN payment_coverage_projections cp ON cp.order_id = p.order_id
        WHERE 1 = 1 ${providerFilter}
        GROUP BY p.order_id, cp.order_id, cp.evaluated_at
        HAVING cp.order_id IS NULL OR cp.evaluated_at < MAX(p.updated_at)
        ORDER BY MAX(p.updated_at) ASC
        LIMIT ${input.limit}
      `);
    });
  }

  /** Lists direct payments that remain active beyond the reconciliation cutoff. */
  async findPaymentsAwaitingReconciliation(input: {
    before: Date;
    limit: number;
    provider?: string;
  }): Promise<PaymentWithAttempts[]> {
    return this.withSystemTransaction((tx) =>
      tx.payment.findMany({
        where: {
          status: { in: [...ACTIVE_PAYMENT_STATUSES] },
          paymentSessionId: null,
          updatedAt: { lt: input.before },
          ...(input.provider ? { provider: input.provider } : {}),
        },
        include: { attempts: { orderBy: { createdAt: 'desc' } } },
        orderBy: { updatedAt: 'asc' },
        take: input.limit,
      }),
    );
  }

  /** Lists payment sessions that remain active beyond the reconciliation cutoff. */
  async findSessionsAwaitingReconciliation(input: {
    before: Date;
    limit: number;
    provider?: string;
  }): Promise<PaymentSessionWithRelations[]> {
    return this.withSystemTransaction((tx) =>
      tx.paymentSession.findMany({
        where: {
          status: { in: [...ACTIVE_PAYMENT_STATUSES] },
          updatedAt: { lt: input.before },
          ...(input.provider ? { provider: input.provider } : {}),
        },
        include: {
          orders: true,
          splits: true,
          payments: { include: { attempts: { orderBy: { createdAt: 'desc' } } } },
          escrowControls: true,
        },
        orderBy: { updatedAt: 'asc' },
        take: input.limit,
      }),
    );
  }

  /** Lists inbox rows whose synchronous processing was interrupted before a terminal processing state. */
  async findReceivedProviderEvents(input: {
    before: Date;
    limit: number;
    provider?: string;
  }): Promise<Array<Prisma.PaymentProviderEventGetPayload<object>>> {
    return this.withSystemTransaction((tx) =>
      tx.paymentProviderEvent.findMany({
        where: {
          processingStatus: 'received',
          receivedAt: { lt: input.before },
          ...(input.provider ? { provider: input.provider } : {}),
        },
        orderBy: { receivedAt: 'asc' },
        take: input.limit,
      }),
    );
  }

  /** Applies a terminal platform escrow resolution exactly once. */
  async markEscrowResolved(input: {
    id: string;
    status: 'released' | 'returned';
    resolution: 'released_to_tenant' | 'returned_to_customer';
    reason: string;
    idempotencyKey: string;
    actorId: string;
    note?: string;
  }): Promise<EscrowControlRecord | null> {
    return this.withSystemTransaction(async (tx) => {
      const updated = await tx.paymentEscrowControl.updateMany({
        where: { id: input.id, status: { in: ['held', 'in_escrow'] } },
        data: {
          status: input.status,
          resolution: input.resolution,
          resolutionReason: input.reason,
          resolutionIdempotencyKey: input.idempotencyKey,
          resolutionActorId: input.actorId,
          resolutionNote: input.note,
          resolvedAt: new Date(),
        },
      });
      if (updated.count === 0) return null;
      return tx.paymentEscrowControl.findUniqueOrThrow({ where: { id: input.id } });
    });
  }

  /** Inserts a provider event into the append-only inbox. */
  async insertProviderEvent(data: {
    provider: string;
    providerEventId: string;
    eventType: string;
    occurredAt: Date;
    rawPayload: unknown;
    paymentId?: string;
    paymentAttemptId?: string;
    paymentSessionId?: string;
  }): Promise<{ id: string; duplicate: boolean }> {
    const baseData = {
      id: ulid(),
      provider: data.provider,
      providerEventId: data.providerEventId,
      eventType: data.eventType,
      occurredAt: data.occurredAt,
      rawPayload: data.rawPayload as Prisma.InputJsonValue,
    };
    try {
      const event = await this.withSystemTransaction((tx) =>
        tx.paymentProviderEvent.create({
          data: {
            ...baseData,
            paymentId: data.paymentId,
            paymentAttemptId: data.paymentAttemptId,
            paymentSessionId: data.paymentSessionId,
          },
        }),
      );
      return { id: event.id, duplicate: false };
    } catch (error) {
      const code = (error as Prisma.PrismaClientKnownRequestError).code;
      if (code === 'P2002') {
        const existing = await this.withSystemTransaction((tx) =>
          tx.paymentProviderEvent.findUnique({
            where: {
              provider_providerEventId: {
                provider: data.provider,
                providerEventId: data.providerEventId,
              },
            },
            select: { id: true },
          }),
        );
        return { id: existing?.id ?? '', duplicate: true };
      }
      // A syntactically valid signed webhook may reference a payment this
      // platform has not seen (or a mismatched attempt pair). The first
      // transaction is rolled back; preserve the append-only inbox row without
      // those optional references in a fresh transaction.
      if (code === 'P2003') {
        const event = await this.withSystemTransaction((tx) =>
          tx.paymentProviderEvent.create({ data: baseData }),
        );
        return { id: event.id, duplicate: false };
      }
      throw error;
    }
  }

  /** Reads authoritative inbox completion state for a Redis replay pointer. */
  async findProcessedProviderEvent(input: {
    id: string;
    provider: string;
    providerEventId: string;
  }): Promise<{ id: string; processed: boolean } | null> {
    return this.withSystemTransaction(async (tx) => {
      const event = await tx.paymentProviderEvent.findUnique({
        where: { id: input.id },
        select: {
          id: true,
          provider: true,
          providerEventId: true,
          processingStatus: true,
        },
      });
      if (
        !event ||
        event.provider !== input.provider ||
        event.providerEventId !== input.providerEventId
      ) {
        return null;
      }
      return { id: event.id, processed: event.processingStatus === 'processed' };
    });
  }

  /** Finds an attempt by internal id or provider reference for webhook mapping. */
  async findAttemptForWebhook(input: {
    paymentAttemptId?: string;
    paymentId?: string;
    provider: string;
    providerReference?: string;
  }) {
    return this.withSystemTransaction((tx) =>
      tx.paymentAttempt.findFirst({
        where: {
          provider: input.provider,
          ...(input.paymentAttemptId ? { id: input.paymentAttemptId } : {}),
          ...(input.paymentId ? { paymentId: input.paymentId } : {}),
          ...(input.providerReference
            ? {
                OR: [
                  { providerIntentId: input.providerReference },
                  { providerPaymentId: input.providerReference },
                ],
              }
            : {}),
        },
        include: { payment: true },
      }),
    );
  }

  /** Applies a validated webhook transition and marks the inbox event. */
  async applyProviderEventTransition(input: {
    eventId?: string;
    paymentId: string;
    paymentAttemptId: string;
    paymentStatus?: string;
    attemptStatus?: string;
    failureReason?: string;
    processingError?: string;
  }): Promise<void> {
    await this.withSystemTransaction(async (tx) => {
      if (input.paymentStatus) {
        await tx.payment.update({
          where: { id: input.paymentId },
          data: { status: input.paymentStatus },
        });
      }
      if (input.attemptStatus) {
        const terminal = ['completed', 'failed', 'timeout'].includes(input.attemptStatus);
        await tx.paymentAttempt.update({
          where: { id: input.paymentAttemptId },
          data: {
            status: input.attemptStatus,
            failureReason: input.failureReason,
            ...(terminal ? { completedAt: new Date() } : {}),
          },
        });
      }
      if (input.eventId) {
        await tx.paymentProviderEvent.update({
          where: { id: input.eventId },
          data: {
            processingStatus: input.processingError ? 'failed' : 'processed',
            processingError: input.processingError,
          },
        });
      }
    });
  }

  /** Marks an inbox event as failed without mutating payment truth. */
  async markProviderEventFailed(eventId: string, processingError: string): Promise<void> {
    await this.withSystemTransaction((tx) =>
      tx.paymentProviderEvent.update({
        where: { id: eventId },
        data: { processingStatus: 'failed', processingError: processingError.slice(0, 500) },
      }),
    );
  }

  /** Marks an inbox event as processed without mutating payment truth. */
  async markProviderEventObserved(eventId: string): Promise<void> {
    await this.withSystemTransaction((tx) =>
      tx.paymentProviderEvent.update({
        where: { id: eventId },
        data: { processingStatus: 'processed' },
      }),
    );
  }

  /** Executes writes under the explicit system actor required by payment RLS. */
  private async withSystemTransaction<T>(
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const context = {
      accountId: 'payment-service',
      scope: 'system',
      identityId: 'payment-service',
    };
    return AuthContextManager.withContext(context, () =>
      AuthContextManager.withRlsTransaction(this.prisma, (tx) =>
        operation(tx as Prisma.TransactionClient),
      ),
    );
  }
}
