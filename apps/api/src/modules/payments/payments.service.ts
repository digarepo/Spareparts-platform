import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  CreatePaymentIntentRequestSchema,
  CreatePaymentIntentResponseSchema,
  PaymentClientActionSchema,
  PaymentIdempotencyKeySchema,
  PaymentProviderWebhookSchema,
  decimalStringToMinorUnits,
  isValidPaymentAttemptStatusTransition,
  isValidPaymentStatusTransition,
  type CreatePaymentIntentResponse,
  type PaymentClientAction,
  type PaymentListView,
  type PaymentProviderWebhook,
  type PaymentView,
} from '@spareparts/contracts/payments';
import { mapProviderEventType } from '@spareparts/domains/payments';
import { PrismaService } from '../../prisma/prisma.service';
import { PaymentRepository } from './payment.repository';
import { SandboxPaymentProvider } from './providers/sandbox-payment.provider';

/**
 * Payment application service.
 *
 * @remarks
 * - Customers initiate attempts; they never supply amounts or mutate payment
 *   truth directly.
 * - Orders remain the obligation authority. Payment failure is isolated and
 *   never cancels or rewrites an order.
 * - The sandbox provider exercises the production-shaped provider port in
 *   development/test; real Telebirr/EthSwitch adapters can be added behind the
 *   same boundary without changing payment semantics.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly repository: PaymentRepository,
    private readonly provider: SandboxPaymentProvider,
  ) {}

  /** Initiates or replays a payment attempt for exactly one tenant obligation. */
  async initiatePayment(input: {
    customerId: string;
    body: unknown;
    idempotencyKeyHeader?: string;
  }): Promise<CreatePaymentIntentResponse> {
    const request = CreatePaymentIntentRequestSchema.parse(input.body);
    const idempotencyKey = PaymentIdempotencyKeySchema.parse(
      input.idempotencyKeyHeader ?? request.idempotencyKey,
    );

    if (
      input.idempotencyKeyHeader &&
      request.idempotencyKey &&
      input.idempotencyKeyHeader !== request.idempotencyKey
    ) {
      throw new BadRequestException('Payment idempotency keys in header and body differ');
    }

    const order = await this.prismaService.db.order.findFirst({
      where: {
        id: request.orderId,
        tenantId: request.tenantId,
        customerId: input.customerId,
      },
    });
    if (!order) {
      throw new NotFoundException('Order not found or access denied');
    }
    if (['cancelled', 'completed'].includes(order.status)) {
      throw new ConflictException(`Order is not eligible for payment in status: ${order.status}`);
    }

    const amountMinor = decimalStringToMinorUnits(order.totalAmount, order.currency);
    const fingerprint = this.requestFingerprint({
      orderId: request.orderId,
      tenantId: request.tenantId,
      method: request.method,
      amountMinor,
      currency: order.currency,
    });

    const replay = await this.repository.findAttemptByIdempotencyKey(
      input.customerId,
      request.orderId,
      idempotencyKey,
    );
    if (replay) {
      const existingFingerprint = this.readAttemptFingerprint(replay.providerPayload);
      if (existingFingerprint !== fingerprint) {
        throw new ConflictException('Idempotency key was already used with a different payment');
      }
      const payment = await this.repository.findById(replay.paymentId);
      if (!payment) throw new NotFoundException('Payment not found');
      this.logger.log('Replaying idempotent payment initiation', {
        customerId: input.customerId,
        orderId: request.orderId,
        paymentId: replay.paymentId,
      });
      return this.toInitiationResponse(payment, true);
    }

    const succeeded = await this.repository.findSucceededPayment(
      request.orderId,
      request.tenantId,
      input.customerId,
    );
    if (succeeded) {
      throw new ConflictException('Order obligation is already paid');
    }

    const active = await this.repository.findActivePayment(
      request.orderId,
      request.tenantId,
      input.customerId,
    );
    if (active) {
      throw new ConflictException('A payment is already in progress for this order obligation');
    }

    if (request.provider && request.provider !== this.provider.name) {
      throw new BadRequestException(`Unsupported payment provider: ${request.provider}`);
    }

    const created = await this.repository
      .createInitiatedPayment({
        orderId: request.orderId,
        tenantId: request.tenantId,
        customerId: input.customerId,
        amountMinor,
        currency: order.currency,
        provider: this.provider.name,
        method: request.method,
        idempotencyKey,
        requestFingerprint: fingerprint,
        metadata: {
          returnUrl: request.returnUrl,
          cancelUrl: request.cancelUrl,
        },
      })
      .catch((error: unknown) => {
        // Concurrent first attempts race on the database-level partial unique
        // active-payment index. That is an obligation conflict, not a server fault.
        if ((error as { code?: unknown }).code === 'P2002') {
          throw new ConflictException('A payment is already in progress for this order obligation');
        }
        throw error;
      });
    const attempt = created.attempts[0];
    if (!attempt) throw new Error('Payment attempt was not persisted');

    let initiation;
    try {
      initiation = await this.provider.createPaymentIntent({
        paymentId: created.id,
        paymentAttemptId: attempt.id,
        orderId: request.orderId,
        tenantId: request.tenantId,
        customerId: input.customerId,
        amount: { amountMinor, currency: order.currency },
        method: request.method,
        returnUrl: request.returnUrl,
        cancelUrl: request.cancelUrl,
      });
    } catch (error) {
      // A provider throw means no usable provider reference was returned, so
      // this pre-reference attempt can safely become a terminal failure.
      const reason = error instanceof Error ? error.message : 'Provider initiation failed';
      await this.repository.markInitiationFailed(created.id, attempt.id, reason);
      this.logger.warn('Payment initiation failed without cancelling the order', {
        customerId: input.customerId,
        orderId: request.orderId,
        paymentId: created.id,
        paymentAttemptId: attempt.id,
      });
      throw new BadGatewayException('Payment provider could not initiate the payment');
    }

    // Once the provider returns a reference, persistence failure must not be
    // reinterpreted as provider failure: doing so could misrepresent a real
    // external payment intent. The error propagates for retry/reconciliation.
    const completed = await this.repository.completeProviderInitiation({
      paymentId: created.id,
      paymentAttemptId: attempt.id,
      providerIntentId: initiation.providerIntentId,
      providerPaymentId: initiation.providerPaymentId,
      clientAction: initiation.clientAction as unknown as Record<string, unknown>,
      providerPayload: initiation.providerPayload,
      requestFingerprint: fingerprint,
    });

    this.logger.log('Payment initiation completed', {
      customerId: input.customerId,
      orderId: request.orderId,
      paymentId: created.id,
      paymentAttemptId: attempt.id,
    });
    return this.toInitiationResponse(completed, false);
  }

  /** Returns one customer/tenant-visible payment under the active RLS context. */
  async getPayment(id: string): Promise<PaymentView> {
    const payment = await this.repository.findById(id);
    if (!payment) throw new NotFoundException('Payment not found or access denied');
    return this.toPaymentView(payment);
  }

  /** Returns payments for one order under the active RLS context. */
  async getOrderPayments(orderId: string): Promise<PaymentListView> {
    const payments = await this.repository.findByOrderId(orderId);
    return { payments: payments.map((payment) => this.toPaymentView(payment)) };
  }

  /** Verifies, deduplicates, and processes a provider webhook. */
  async processWebhook(payload: unknown, signature: string | undefined) {
    if (!this.provider.verifyWebhookSignature(payload, signature)) {
      throw new BadRequestException('Invalid payment webhook signature');
    }
    const webhook = PaymentProviderWebhookSchema.parse(payload);
    if (webhook.provider !== this.provider.name) {
      throw new BadRequestException('Unsupported webhook provider');
    }

    const inbox = await this.repository.insertProviderEvent({
      provider: webhook.provider,
      providerEventId: webhook.providerEventId,
      eventType: webhook.eventType,
      occurredAt: new Date(webhook.occurredAt),
      rawPayload: webhook,
      paymentId: webhook.paymentId,
      paymentAttemptId: webhook.paymentAttemptId,
    });
    if (inbox.duplicate) {
      return { accepted: true, duplicate: true, providerEventId: webhook.providerEventId };
    }

    await this.processProviderEvent(webhook, inbox.id);
    return { accepted: true, duplicate: false, providerEventId: webhook.providerEventId };
  }

  private async processProviderEvent(
    webhook: PaymentProviderWebhook,
    eventId: string,
  ): Promise<void> {
    const transition = mapProviderEventType(webhook.eventType);
    if (!transition) {
      await this.repository.markProviderEventObserved(eventId);
      return;
    }

    const attempt = await this.repository.findAttemptForWebhook({
      paymentAttemptId: webhook.paymentAttemptId,
      paymentId: webhook.paymentId,
      provider: webhook.provider,
      providerReference: webhook.providerReference,
    });
    if (!attempt) {
      await this.repository.applyProviderEventTransition({
        eventId,
        paymentId: webhook.paymentId ?? '',
        paymentAttemptId: webhook.paymentAttemptId ?? '',
        processingError: 'Webhook could not be mapped to a payment attempt',
      });
      throw new BadRequestException('Webhook could not be mapped to a payment attempt');
    }

    const paymentTransitionValid =
      attempt.payment.status === transition.paymentStatus ||
      isValidPaymentStatusTransition(
        attempt.payment.status as Parameters<typeof isValidPaymentStatusTransition>[0],
        transition.paymentStatus,
      );
    const attemptTransitionValid =
      attempt.status === transition.attemptStatus ||
      isValidPaymentAttemptStatusTransition(
        attempt.status as Parameters<typeof isValidPaymentAttemptStatusTransition>[0],
        transition.attemptStatus,
      );

    // A provider timeout terminates the customer-facing attempt flow but is
    // not proof of the financial outcome. If a later definitive event arrives,
    // converge the payment while preserving the timed-out attempt as history.
    if (
      paymentTransitionValid &&
      !attemptTransitionValid &&
      attempt.status === 'timeout' &&
      ['succeeded', 'failed'].includes(transition.paymentStatus)
    ) {
      await this.repository.applyProviderEventTransition({
        eventId,
        paymentId: attempt.paymentId,
        paymentAttemptId: attempt.id,
        paymentStatus: transition.paymentStatus,
        failureReason: transition.failureReason,
      });
      this.logger.warn('Definitive provider event reconciled a timed-out payment attempt', {
        eventType: webhook.eventType,
        paymentId: attempt.paymentId,
        paymentAttemptId: attempt.id,
        paymentStatus: transition.paymentStatus,
        attemptStatus: attempt.status,
      });
      return;
    }

    // Late events are observations, never rewrites of terminal financial truth.
    if (!paymentTransitionValid || !attemptTransitionValid) {
      await this.repository.markProviderEventObserved(eventId);
      this.logger.warn('Late provider event observed without rewriting terminal payment state', {
        eventType: webhook.eventType,
        paymentId: attempt.paymentId,
        paymentAttemptId: attempt.id,
        paymentStatus: attempt.payment.status,
        attemptStatus: attempt.status,
      });
      return;
    }

    await this.repository.applyProviderEventTransition({
      eventId,
      paymentId: attempt.paymentId,
      paymentAttemptId: attempt.id,
      paymentStatus: transition.paymentStatus,
      attemptStatus: transition.attemptStatus,
      failureReason: this.providerFailureReason(webhook, transition.failureReason),
    });
    this.logger.log('Provider payment event applied', {
      eventType: webhook.eventType,
      paymentId: attempt.paymentId,
      paymentAttemptId: attempt.id,
      paymentStatus: transition.paymentStatus,
      attemptStatus: transition.attemptStatus,
    });
  }

  private providerFailureReason(
    webhook: PaymentProviderWebhook,
    fallback = 'Provider reported payment outcome',
  ): string {
    const reason =
      webhook.payload && typeof webhook.payload === 'object'
        ? (webhook.payload as Record<string, unknown>).reason
        : undefined;
    if (typeof reason === 'string' && reason.length > 0) {
      return `${fallback}: ${reason}`.slice(0, 500);
    }
    return fallback;
  }

  private requestFingerprint(input: Record<string, unknown>): string {
    const canonical = Object.keys(input)
      .sort()
      .map((key) => `${key}:${String(input[key])}`)
      .join('|');
    return createHash('sha256').update(canonical).digest('hex');
  }

  private readAttemptFingerprint(payload: unknown): string | undefined {
    if (payload && typeof payload === 'object') {
      const value = (payload as Record<string, unknown>).requestFingerprint;
      if (typeof value === 'string') return value;
    }
    return undefined;
  }

  private toInitiationResponse(
    payment: {
      id: string;
      amountMinor: bigint;
      currency: string;
      status: string;
      provider: string;
      createdAt: Date;
      attempts: Array<{
        id: string;
        status: string;
        providerIntentId: string | null;
        providerPaymentId: string | null;
        providerPayload: unknown;
      }>;
    },
    replay: boolean,
  ): CreatePaymentIntentResponse {
    const attempt = payment.attempts[0];
    if (!attempt) throw new Error('Payment has no attempts');
    return CreatePaymentIntentResponseSchema.parse({
      paymentId: payment.id,
      paymentAttemptId: attempt.id,
      status: payment.status,
      attemptStatus: attempt.status,
      provider: payment.provider,
      method: this.readPaymentMethod((payment as { metadata?: unknown }).metadata),
      amount: { amountMinor: Number(payment.amountMinor), currency: payment.currency },
      providerReference: attempt.providerPaymentId ?? attempt.providerIntentId ?? undefined,
      clientAction: this.readClientAction(attempt.providerPayload),
      idempotentReplay: replay,
      createdAt: payment.createdAt.toISOString(),
    });
  }

  private readPaymentMethod(metadata: unknown): PaymentView['method'] {
    if (metadata && typeof metadata === 'object') {
      const method = (metadata as Record<string, unknown>).method;
      if (method === 'mobile_money' || method === 'card' || method === 'bank_transfer') {
        return method;
      }
    }
    return undefined;
  }

  private readClientAction(payload: unknown): PaymentClientAction {
    if (payload && typeof payload === 'object') {
      const parsed = PaymentClientActionSchema.safeParse(
        (payload as Record<string, unknown>).clientAction,
      );
      if (parsed.success) return parsed.data;
    }
    return { type: 'none' };
  }

  private toPaymentView(payment: {
    id: string;
    orderId: string;
    tenantId: string;
    customerId: string;
    status: string;
    provider: string;
    amountMinor: bigint;
    currency: string;
    createdAt: Date;
    updatedAt: Date;
    attempts: Array<{
      id: string;
      paymentId: string;
      status: string;
      providerIntentId: string | null;
      providerPaymentId: string | null;
      failureReason: string | null;
      providerPayload?: unknown;
      createdAt: Date;
      completedAt: Date | null;
    }>;
  }): PaymentView {
    return {
      id: payment.id,
      orderId: payment.orderId,
      tenantId: payment.tenantId,
      customerId: payment.customerId,
      status: payment.status as PaymentView['status'],
      provider: payment.provider,
      method: this.readPaymentMethod((payment as { metadata?: unknown }).metadata),
      amount: { amountMinor: Number(payment.amountMinor), currency: payment.currency },
      attempts: payment.attempts.map((attempt) => ({
        id: attempt.id,
        paymentId: attempt.paymentId,
        status: attempt.status as PaymentView['attempts'][number]['status'],
        providerReference: attempt.providerPaymentId ?? attempt.providerIntentId ?? undefined,
        failureReason: attempt.failureReason ?? undefined,
        clientAction: this.readClientAction(attempt.providerPayload),
        createdAt: attempt.createdAt.toISOString(),
        completedAt: attempt.completedAt?.toISOString(),
      })),
      createdAt: payment.createdAt.toISOString(),
      updatedAt: payment.updatedAt.toISOString(),
    };
  }
}
