import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';

const ACTIVE_PAYMENT_STATUSES = ['pending', 'processing', 'authorized', 'held'] as const;

type PaymentWithAttempts = Prisma.PaymentGetPayload<{
  include: { attempts: { orderBy: { createdAt: 'desc' } } };
}>;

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

  /** Inserts a provider event into the append-only inbox. */
  async insertProviderEvent(data: {
    provider: string;
    providerEventId: string;
    eventType: string;
    occurredAt: Date;
    rawPayload: unknown;
    paymentId?: string;
    paymentAttemptId?: string;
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
          },
        }),
      );
      return { id: event.id, duplicate: false };
    } catch (error) {
      const code = (error as Prisma.PrismaClientKnownRequestError).code;
      if (code === 'P2002') {
        return { id: '', duplicate: true };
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
