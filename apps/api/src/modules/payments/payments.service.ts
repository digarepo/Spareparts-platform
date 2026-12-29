import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  CreatePaymentIntentRequestSchema,
  CreatePaymentIntentResponseSchema,
  CreatePaymentSessionRequestSchema,
  CreatePaymentSessionResponseSchema,
  EscrowControlViewSchema,
  PaymentClientActionSchema,
  PaymentIdempotencyKeySchema,
  PaymentCoverageProjectionListResponseSchema,
  PaymentCoverageStatusSchema,
  PaymentTenantIdSchema,
  PaymentProviderWebhookSchema,
  ResolveEscrowRequestSchema,
  ResolveEscrowResponseSchema,
  decimalStringToMinorUnits,
  isValidPaymentAttemptStatusTransition,
  isValidPaymentStatusTransition,
  type CreatePaymentIntentResponse,
  type CreatePaymentSessionResponse,
  type EscrowControlView,
  type PaymentClientAction,
  type PaymentCoverageEvaluation,
  type PaymentListView,
  type PaymentMethod,
  type PaymentMethodsResponse,
  type PaymentProviderWebhook,
  type PaymentSessionView,
  TenantPaymentDetailSchema,
  TenantPaymentListResponseSchema,
  TenantPaymentOutcomesSummarySchema,
  type TenantPaymentDetail,
  type TenantPaymentListResponse,
  type TenantPaymentOutcomesSummary,
  type PaymentView,
} from '@spareparts/contracts/payments';
import {
  assertEscrowResolutionPermitted,
  computePaymentSessionSplits,
  escrowResolutionForAction,
  evaluatePaymentCoverage,
  mapProviderEventType,
  sumPaymentSessionSplits,
  OrderReconciliationPort,
  type PaymentProviderPort,
  type PaymentProviderVerificationResult,
} from '@spareparts/domains/payments';
import { PrismaService } from '../../prisma/prisma.service';
import { PaymentRepository } from './payment.repository';
import { PaymentProviderRegistry } from './providers/payment-provider.registry';
import {
  DistributedLockService,
  RedisLockUnavailableError,
} from '../../redis/distributed-lock.service';
import { paymentWebhookIdempotencyKey, providerEventLockKey } from '../../redis/redis-keys';
import { IdempotencyService, IdempotencyState } from '../../shared/services/idempotency.service';
import { MetricsHooks, safeObserve } from '../../infrastructure/observability';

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
    private readonly providers: PaymentProviderRegistry,
    private readonly reconciliation: OrderReconciliationPort,
    private readonly locks: DistributedLockService,
    private readonly idempotency: IdempotencyService,
    private readonly metrics: MetricsHooks,
  ) {}

  /** Initiates or replays a payment attempt for exactly one tenant obligation. */
  async initiatePayment(input: {
    customerId: string;
    body: unknown;
    idempotencyKeyHeader?: string;
  }): Promise<CreatePaymentIntentResponse> {
    const started = performance.now();
    try {
      const result = await this.initiatePaymentCore(input);
      safeObserve('payment_initiation_metrics', () => {
        this.metrics.incrementCounter('payment_initiation_total', {
          route_class: 'payments',
          result: 'success',
        });
        this.metrics.observeLatency('payment_initiation_duration_ms', performance.now() - started, {
          route_class: 'payments',
          result: 'success',
        });
      });
      return result;
    } catch (error) {
      safeObserve('payment_initiation_metrics', () => {
        this.metrics.incrementCounter('payment_initiation_total', {
          route_class: 'payments',
          result: 'failure',
        });
      });
      throw error;
    }
  }

  private async initiatePaymentCore(input: {
    customerId: string;
    body: unknown;
    idempotencyKeyHeader?: string;
  }): Promise<CreatePaymentIntentResponse> {
    const request = CreatePaymentIntentRequestSchema.parse(input.body);
    this.assertCustomerNavigationUrlsAllowed(request);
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

    this.assertPaymentsEnabled();
    const provider = this.providers.get(request.provider);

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

    this.assertProviderCapabilities(provider, {
      method: request.method,
      currency: order.currency,
      flow: 'direct',
    });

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

    const created = await this.repository
      .createInitiatedPayment({
        orderId: request.orderId,
        tenantId: request.tenantId,
        customerId: input.customerId,
        amountMinor,
        currency: order.currency,
        provider: provider.name,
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
    await this.emitOrderCoverage(created.orderId);
    const attempt = created.attempts[0];
    if (!attempt) throw new Error('Payment attempt was not persisted');

    let initiation;
    try {
      initiation = await provider.createPaymentIntent({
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
  /** Paginated, privacy-safe tenant payment outcomes list. */
  async listTenantPayments(
    tenantId: string,
    options: { status?: string; search?: string; page?: number; limit?: number },
  ): Promise<TenantPaymentListResponse> {
    const page = Math.max(1, options.page ?? 1);
    const limit = Math.min(100, Math.max(1, options.limit ?? 20));
    const result = await this.repository.listTenantPaymentsPaginated(tenantId, {
      status: options.status,
      search: options.search,
      page,
      limit,
    });
    return TenantPaymentListResponseSchema.parse({
      payments: result.rows.map((payment) => {
        const view = this.toPaymentView(payment);
        const latestFailure = view.attempts.find(
          (attempt) => attempt.status === 'failed' && attempt.failureReason,
        );
        return {
          id: view.id,
          orderId: view.orderId,
          status: view.status,
          provider: view.provider,
          method: view.method,
          amount: view.amount,
          latestFailureReason: latestFailure?.failureReason,
          orderPaymentCount: result.paymentCountByOrder.get(view.orderId) ?? 1,
          createdAt: view.createdAt,
          updatedAt: view.updatedAt,
        };
      }),
      pagination: { page, limit, total: result.total, totalPages: Math.ceil(result.total / limit) },
    });
  }

  /** Aggregated tenant payment outcome counts and failure reason codes. */
  async summarizeTenantPaymentOutcomes(tenantId: string): Promise<TenantPaymentOutcomesSummary> {
    const summary = await this.repository.summarizeTenantPaymentOutcomes(tenantId);
    // One outcome per order: covering money wins, then refund evidence, then
    // exhaustive failure, otherwise the order's payment is still open.
    const byOrder = new Map<string, string[]>();
    for (const row of summary.orderPayments) {
      const statuses = byOrder.get(row.orderId) ?? [];
      statuses.push(row.status);
      byOrder.set(row.orderId, statuses);
    }
    const counts = { paid: 0, unpaid: 0, failed: 0, refunded: 0 };
    for (const statuses of byOrder.values()) {
      if (statuses.some((status) => ['succeeded', 'held', 'authorized'].includes(status))) {
        counts.paid += 1;
      } else if (statuses.includes('refunded')) {
        counts.refunded += 1;
      } else if (
        statuses.length > 0 &&
        statuses.every((status) => ['failed', 'expired', 'cancelled'].includes(status))
      ) {
        counts.failed += 1;
      } else {
        counts.unpaid += 1;
      }
    }
    return TenantPaymentOutcomesSummarySchema.parse({
      counts,
      failureReasons: summary.failureReasons,
    });
  }

  /** Privacy-safe tenant payment detail without customer identity or provider artifacts. */
  async getTenantPaymentDetail(id: string): Promise<TenantPaymentDetail> {
    const payment = await this.repository.findById(id);
    if (!payment) throw new NotFoundException('Payment not found or access denied');
    const view = this.toPaymentView(payment);
    return TenantPaymentDetailSchema.parse({
      id: view.id,
      orderId: view.orderId,
      tenantId: view.tenantId,
      status: view.status,
      provider: view.provider,
      method: view.method,
      amount: view.amount,
      attempts: view.attempts.map((attempt) => ({
        id: attempt.id,
        paymentId: attempt.paymentId,
        status: attempt.status,
        failureReason: attempt.failureReason,
        createdAt: attempt.createdAt,
        completedAt: attempt.completedAt,
      })),
      createdAt: view.createdAt,
      updatedAt: view.updatedAt,
    });
  }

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

  /** Initiates or replays one customer-facing payment session across order obligations. */
  async initiatePaymentSession(input: {
    customerId: string;
    body: unknown;
    idempotencyKeyHeader?: string;
  }): Promise<CreatePaymentSessionResponse> {
    const request = CreatePaymentSessionRequestSchema.parse(input.body);
    this.assertCustomerNavigationUrlsAllowed(request);
    const idempotencyKey = PaymentIdempotencyKeySchema.parse(
      input.idempotencyKeyHeader ?? request.idempotencyKey,
    );
    if (
      input.idempotencyKeyHeader &&
      request.idempotencyKey &&
      input.idempotencyKeyHeader !== request.idempotencyKey
    ) {
      throw new BadRequestException('Payment session idempotency keys in header and body differ');
    }

    this.assertPaymentsEnabled();
    const provider = this.providers.get(request.provider);

    const orders = await this.prismaService.db.order.findMany({
      where: { id: { in: request.orderIds }, customerId: input.customerId },
    });
    if (orders.length !== request.orderIds.length) {
      throw new NotFoundException('One or more orders were not found or access was denied');
    }
    const ineligible = orders.find((order) => ['cancelled', 'completed'].includes(order.status));
    if (ineligible) {
      throw new ConflictException(
        `Order is not eligible for payment in status: ${ineligible.status}`,
      );
    }

    let computedSplits;
    try {
      computedSplits = computePaymentSessionSplits(
        orders.map((order) => ({
          orderId: order.id,
          tenantId: order.tenantId,
          totalAmount: order.totalAmount,
          currency: order.currency,
        })),
      );
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Invalid payment session obligations',
      );
    }
    const currency = orders[0]?.currency;
    if (!currency) throw new BadRequestException('Payment session requires at least one order');
    this.assertProviderCapabilities(provider, {
      method: request.method,
      currency,
      flow: 'session',
    });
    const totalAmountMinor = sumPaymentSessionSplits(computedSplits);
    const fingerprint = this.requestFingerprint({
      orderIds: [...request.orderIds].sort().join(','),
      method: request.method,
      amountMinor: totalAmountMinor,
      currency,
    });

    const replay = await this.repository.findSessionByIdempotencyKey(
      input.customerId,
      idempotencyKey,
    );
    if (replay) {
      if (replay.requestFingerprint !== fingerprint) {
        throw new ConflictException(
          'Idempotency key was already used with a different payment session',
        );
      }
      return this.toSessionResponse(replay, true);
    }

    const blockingPayments = await this.prismaService.db.payment.findMany({
      where: {
        orderId: { in: request.orderIds },
        customerId: input.customerId,
        status: { in: ['pending', 'processing', 'authorized', 'held', 'succeeded'] },
      },
      select: { id: true, status: true },
    });
    if (blockingPayments.some((payment) => payment.status === 'succeeded')) {
      throw new ConflictException('One or more order obligations are already paid');
    }
    if (blockingPayments.length > 0) {
      throw new ConflictException('A payment is already in progress for one or more obligations');
    }

    const created = await this.repository
      .createInitiatedSession({
        customerId: input.customerId,
        currency,
        totalAmountMinor,
        provider: provider.name,
        method: request.method,
        idempotencyKey,
        requestFingerprint: fingerprint,
        metadata: {
          returnUrl: request.returnUrl,
          cancelUrl: request.cancelUrl,
        },
        obligations: computedSplits.map((split) => ({
          orderId: split.orderId,
          tenantId: split.tenantId,
          amountMinor: split.amount.amountMinor,
        })),
      })
      .catch(async (error: unknown) => {
        if ((error as { code?: unknown }).code === 'P2002') {
          const racedReplay = await this.repository.findSessionByIdempotencyKey(
            input.customerId,
            idempotencyKey,
          );
          if (racedReplay && racedReplay.requestFingerprint === fingerprint) {
            return racedReplay;
          }
          throw new ConflictException(
            'A payment is already in progress for one or more obligations',
          );
        }
        throw error;
      });

    for (const orderId of request.orderIds) {
      await this.emitOrderCoverage(orderId);
    }

    let initiation;
    try {
      initiation = await provider.createPaymentSession({
        paymentSessionId: created.id,
        customerId: input.customerId,
        orderIds: request.orderIds,
        totalAmount: { amountMinor: totalAmountMinor, currency },
        method: request.method,
        returnUrl: request.returnUrl,
        cancelUrl: request.cancelUrl,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Provider session initiation failed';
      await this.repository.markSessionInitiationFailed(created.id, reason);
      this.logger.warn('Payment session initiation failed without cancelling orders', {
        customerId: input.customerId,
        paymentSessionId: created.id,
        orderIds: request.orderIds,
      });
      throw new BadGatewayException('Payment provider could not initiate the payment session');
    }

    const completed = await this.repository.completeProviderSessionInitiation({
      paymentSessionId: created.id,
      providerSessionReference: initiation.providerSessionReference,
      clientAction: initiation.clientAction as unknown as Record<string, unknown>,
      providerPayload: initiation.providerPayload,
    });
    this.logger.log('Payment session initiation completed', {
      customerId: input.customerId,
      paymentSessionId: created.id,
      orderIds: request.orderIds,
    });
    return this.toSessionResponse(completed, false);
  }

  /** Returns one customer-visible payment session under the active RLS context. */
  async getPaymentSession(id: string): Promise<PaymentSessionView> {
    const session = await this.repository.findSessionById(id);
    if (!session) throw new NotFoundException('Payment session not found or access denied');
    return this.toSessionView(session);
  }

  /** Returns customer-visible payment sessions covering one order. */
  async getOrderPaymentSessions(orderId: string): Promise<{ sessions: PaymentSessionView[] }> {
    const sessions = await this.repository.findSessionsByOrderId(orderId);
    return { sessions: sessions.map((session) => this.toSessionView(session)) };
  }

  /** Evaluates payment coverage explicitly for one tenant obligation. */
  async getOrderCoverage(orderId: string): Promise<PaymentCoverageEvaluation> {
    const order = await this.prismaService.db.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Order not found or access denied');
    const payments = await this.repository.findByOrderId(orderId);
    return evaluatePaymentCoverage({
      orderId: order.id,
      tenantId: order.tenantId,
      amountDue: {
        amountMinor: decimalStringToMinorUnits(order.totalAmount, order.currency),
        currency: order.currency,
      },
      payments: payments.map((payment) => ({
        id: payment.id,
        status: payment.status as PaymentView['status'],
        amount: { amountMinor: Number(payment.amountMinor), currency: payment.currency },
      })),
    });
  }

  /** Lists bounded durable coverage projections under platform finance authority. */
  async listCoverageProjections(input: {
    tenantId?: string;
    coverageStatus?: string;
    limit?: string;
  }) {
    if (
      input.coverageStatus &&
      !PaymentCoverageStatusSchema.safeParse(input.coverageStatus).success
    ) {
      throw new BadRequestException('Invalid payment coverage status');
    }
    if (input.tenantId && !PaymentTenantIdSchema.safeParse(input.tenantId).success) {
      throw new BadRequestException('Invalid tenant identifier');
    }
    if (input.limit !== undefined && !/^\d+$/.test(input.limit)) {
      throw new BadRequestException('Coverage projection limit must be an integer');
    }
    const parsedLimit = input.limit === undefined ? 50 : Number.parseInt(input.limit, 10);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
      throw new BadRequestException('Coverage projection limit must be between 1 and 100');
    }
    const projections = await this.repository.listCoverageProjections({
      ...(input.tenantId ? { tenantId: input.tenantId } : {}),
      ...(input.coverageStatus ? { coverageStatus: input.coverageStatus } : {}),
      limit: parsedLimit,
    });
    return PaymentCoverageProjectionListResponseSchema.parse({
      projections: projections.map((projection) => ({
        orderId: projection.orderId,
        tenantId: projection.tenantId,
        customerId: projection.customerId,
        amountDue: {
          amountMinor: Number(projection.amountDueMinor),
          currency: projection.currency,
        },
        amountCovered: {
          amountMinor: Number(projection.amountCoveredMinor),
          currency: projection.currency,
        },
        coverageStatus: projection.coverageStatus,
        contributingPaymentIds: projection.contributingPaymentIds,
        evaluatedAt: projection.evaluatedAt.toISOString(),
        updatedAt: projection.updatedAt.toISOString(),
      })),
    });
  }

  /** Lists escrow controls for one session under the active RLS context. */
  async getSessionEscrowControls(
    paymentSessionId: string,
  ): Promise<{ escrowControls: EscrowControlView[] }> {
    const controls = await this.repository.findEscrowBySessionId(paymentSessionId);
    return { escrowControls: controls.map((control) => this.toEscrowView(control)) };
  }

  /** Resolves escrow explicitly under platform authority. */
  async resolveEscrow(input: {
    escrowId: string;
    action: 'release' | 'return';
    actorId: string;
    body: unknown;
  }) {
    const request = ResolveEscrowRequestSchema.parse(input.body);
    const existing = await this.repository.findEscrowByIdSystem(input.escrowId);
    if (!existing) throw new NotFoundException('Escrow control not found');

    const resolution = escrowResolutionForAction(input.action);
    const targetStatus = input.action === 'release' ? 'released' : 'returned';
    if (['released', 'returned'].includes(existing.status)) {
      if (
        existing.resolution === resolution &&
        existing.resolutionIdempotencyKey === request.idempotencyKey
      ) {
        return ResolveEscrowResponseSchema.parse({
          escrow: this.toEscrowView(existing),
          idempotentReplay: true,
        });
      }
      throw new ConflictException('Escrow control is already resolved');
    }

    try {
      assertEscrowResolutionPermitted({
        actorScope: 'platform',
        action: input.action,
        status: existing.status as EscrowControlView['status'],
      });
    } catch (error) {
      throw new ConflictException(
        error instanceof Error ? error.message : 'Escrow cannot be resolved',
      );
    }

    const updated = await this.repository.markEscrowResolved({
      id: input.escrowId,
      status: targetStatus,
      resolution: resolution as 'released_to_tenant' | 'returned_to_customer',
      reason: request.reason,
      idempotencyKey: request.idempotencyKey,
      actorId: input.actorId,
      note: request.note,
    });
    if (!updated) {
      const raced = await this.repository.findEscrowByIdSystem(input.escrowId);
      if (
        raced &&
        raced.resolution === resolution &&
        raced.resolutionIdempotencyKey === request.idempotencyKey
      ) {
        return ResolveEscrowResponseSchema.parse({
          escrow: this.toEscrowView(raced),
          idempotentReplay: true,
        });
      }
      throw new ConflictException('Escrow control resolution changed concurrently');
    }

    this.logger.log('Escrow control resolved', {
      escrowId: input.escrowId,
      action: input.action,
      actorId: input.actorId,
    });
    return ResolveEscrowResponseSchema.parse({
      escrow: this.toEscrowView(updated),
      idempotentReplay: false,
    });
  }

  /** Lists the online payment methods enabled by the configured provider. */
  listPaymentMethods(): PaymentMethodsResponse {
    const { methods } = this.providers.defaultProvider().capabilities;
    return { methods: [...methods] };
  }

  /** Fails closed for every online payment operation when payments are disabled. */
  private assertPaymentsEnabled(): void {
    if (this.providers.paymentsDisabled()) {
      throw new ServiceUnavailableException('Payments are disabled on this deployment');
    }
  }

  /** Verifies, deduplicates, and processes a provider webhook. */
  async processWebhook(
    payload: unknown,
    signature: string | undefined,
    providerName = 'sandbox',
    rawBody?: Uint8Array,
  ) {
    this.assertPaymentsEnabled();
    const provider = this.providers.get(providerName);
    if (!provider.verifyWebhookSignature(payload, signature, rawBody)) {
      throw new BadRequestException('Invalid payment webhook signature');
    }

    let normalized: unknown;
    try {
      normalized = provider.normalizeWebhook(payload, rawBody);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Invalid provider webhook payload',
      );
    }
    const webhook = PaymentProviderWebhookSchema.parse(normalized);
    if (webhook.provider !== provider.name) {
      throw new BadRequestException('Unsupported webhook provider');
    }

    const lockKey = providerEventLockKey({
      provider: webhook.provider,
      providerEventId: webhook.providerEventId,
    });
    const webhookIdempotencyKey = paymentWebhookIdempotencyKey({
      provider: webhook.provider,
      providerEventId: webhook.providerEventId,
    });
    const cachedCompletion = await this.idempotency.getResult(webhookIdempotencyKey);
    if (
      cachedCompletion?.state === IdempotencyState.SUCCESS &&
      cachedCompletion.reference?.type === 'payment_provider_event'
    ) {
      // Redis stores only a replay pointer. Authoritative Postgres inbox state
      // must confirm that this exact provider event completed before a replay
      // can be answered without entering the processing path again.
      const authoritativeCompletion = await this.repository.findProcessedProviderEvent({
        id: cachedCompletion.reference.id,
        provider: webhook.provider,
        providerEventId: webhook.providerEventId,
      });
      if (authoritativeCompletion?.processed) {
        return { accepted: true, duplicate: true, providerEventId: webhook.providerEventId };
      }
    }

    try {
      return await this.locks.withLock(lockKey, 30_000, async () => {
        // Chapa and similarly explicit providers use webhooks as notifications,
        // not proof. Confirm success server-side before inserting the inbox row:
        // a transient verification failure must not poison replay deduplication.
        let verification: PaymentProviderVerificationResult | undefined;
        const requestedTransition = mapProviderEventType(webhook.eventType);
        if (requestedTransition?.paymentStatus === 'succeeded' && provider.verifyPayment) {
          if (!webhook.providerReference) {
            throw new BadRequestException(
              'Successful provider webhook omitted a payment reference',
            );
          }
          try {
            verification = await provider.verifyPayment(webhook.providerReference);
          } catch (error) {
            throw new BadGatewayException(
              error instanceof Error
                ? `Payment provider verification failed: ${error.message}`
                : 'Payment provider verification failed',
            );
          }
          if (verification.status === 'pending') {
            throw new BadGatewayException('Payment provider verification is not yet definitive');
          }
          if (verification.status !== 'success') {
            throw new BadRequestException(
              'Provider webhook success contradicts server verification',
            );
          }
        }

        const inbox = await this.repository.insertProviderEvent({
          provider: webhook.provider,
          providerEventId: webhook.providerEventId,
          eventType: webhook.eventType,
          occurredAt: new Date(webhook.occurredAt),
          rawPayload: webhook,
          paymentId: webhook.paymentId,
          paymentAttemptId: webhook.paymentAttemptId,
          paymentSessionId: webhook.paymentSessionId,
        });
        if (inbox.duplicate) {
          if (inbox.id) {
            const authoritativeCompletion = await this.repository.findProcessedProviderEvent({
              id: inbox.id,
              provider: webhook.provider,
              providerEventId: webhook.providerEventId,
            });
            if (authoritativeCompletion?.processed) {
              await this.idempotency.saveSuccessReference(webhookIdempotencyKey, {
                type: 'payment_provider_event',
                id: inbox.id,
              });
            }
          }
          return { accepted: true, duplicate: true, providerEventId: webhook.providerEventId };
        }

        await this.processProviderEvent(webhook, inbox.id, verification);
        await this.idempotency.saveSuccessReference(webhookIdempotencyKey, {
          type: 'payment_provider_event',
          id: inbox.id,
        });
        return { accepted: true, duplicate: false, providerEventId: webhook.providerEventId };
      });
    } catch (error) {
      if (error instanceof RedisLockUnavailableError) {
        throw new ServiceUnavailableException(
          'Payment webhook is already being processed; retry the provider delivery',
        );
      }
      throw error;
    }
  }

  /**
   * Applies one already-authenticated server-side reconciliation event.
   *
   * @remarks This is an internal service boundary used by the reconciliation
   * runner after provider verification has succeeded. It deliberately reuses
   * the same transition, financial-evidence, late-event, escrow, and coverage
   * rules as signed webhook processing. It is not a public HTTP authority.
   */
  async processVerifiedReconciliationEvent(
    webhook: PaymentProviderWebhook,
    eventId: string,
    verification?: PaymentProviderVerificationResult,
  ): Promise<void> {
    await this.processProviderEvent(webhook, eventId, verification);
  }

  private async processProviderEvent(
    webhook: PaymentProviderWebhook,
    eventId: string,
    verification?: PaymentProviderVerificationResult,
  ): Promise<void> {
    const transition = mapProviderEventType(webhook.eventType);
    if (!transition) {
      await this.repository.markProviderEventObserved(eventId);
      return;
    }

    const session = await this.repository.findSessionForWebhook({
      paymentSessionId: webhook.paymentSessionId,
      provider: webhook.provider,
      providerReference: webhook.providerReference,
    });
    if (session) {
      await this.processPaymentSessionEvent(webhook, eventId, session, verification);
      return;
    }
    if (webhook.paymentSessionId) {
      await this.repository.applyProviderEventTransition({
        eventId,
        paymentId: '',
        paymentAttemptId: '',
        processingError: 'Webhook could not be mapped to a payment session',
      });
      throw new BadRequestException('Webhook could not be mapped to a payment session');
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

    if (
      !this.webhookFinancialFieldsMatch(
        webhook,
        Number(attempt.payment.amountMinor),
        attempt.payment.currency,
      ) ||
      !this.verificationMatches(
        verification,
        Number(attempt.payment.amountMinor),
        attempt.payment.currency,
        [attempt.providerIntentId, attempt.providerPaymentId],
        this.providerPayloadString(attempt.providerPayload, 'merchantReference'),
      )
    ) {
      const message = 'Webhook financial evidence does not match the payment obligation';
      await this.repository.markProviderEventFailed(eventId, message);
      throw new BadRequestException(message);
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
      await this.emitOrderCoverage(attempt.payment.orderId);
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
    await this.emitOrderCoverage(attempt.payment.orderId);
    this.logger.log('Provider payment event applied', {
      eventType: webhook.eventType,
      paymentId: attempt.paymentId,
      paymentAttemptId: attempt.id,
      paymentStatus: transition.paymentStatus,
      attemptStatus: transition.attemptStatus,
    });
  }

  private async processPaymentSessionEvent(
    webhook: PaymentProviderWebhook,
    eventId: string,
    session: {
      id: string;
      status: string;
      currency: string;
      totalAmountMinor: bigint;
      providerSessionReference: string | null;
      providerPayload: unknown;
      orders: Array<{ orderId: string }>;
    },
    verification?: PaymentProviderVerificationResult,
  ): Promise<void> {
    const transition = mapProviderEventType(webhook.eventType);
    if (!transition) {
      await this.repository.markProviderEventObserved(eventId);
      return;
    }

    if (
      !this.webhookFinancialFieldsMatch(
        webhook,
        Number(session.totalAmountMinor),
        session.currency,
      ) ||
      !this.verificationMatches(
        verification,
        Number(session.totalAmountMinor),
        session.currency,
        [session.providerSessionReference],
        this.providerPayloadString(session.providerPayload, 'merchantReference'),
      )
    ) {
      const message = 'Webhook financial evidence does not match the payment session obligation';
      await this.repository.markProviderEventFailed(eventId, message);
      throw new BadRequestException(message);
    }

    const valid =
      session.status === transition.paymentStatus ||
      isValidPaymentStatusTransition(
        session.status as Parameters<typeof isValidPaymentStatusTransition>[0],
        transition.paymentStatus,
      );
    if (!valid) {
      await this.repository.markProviderEventObserved(eventId);
      this.logger.warn('Late provider event observed without rewriting terminal session state', {
        eventType: webhook.eventType,
        paymentSessionId: session.id,
        paymentStatus: session.status,
      });
      return;
    }

    await this.repository.applySessionProviderEventTransition({
      eventId,
      paymentSessionId: session.id,
      paymentStatus: transition.paymentStatus,
      failureReason: this.providerFailureReason(webhook, transition.failureReason),
    });
    for (const order of session.orders) {
      await this.emitOrderCoverage(order.orderId);
    }
    this.logger.log('Provider payment session event applied', {
      eventType: webhook.eventType,
      paymentSessionId: session.id,
      paymentStatus: transition.paymentStatus,
    });
  }

  /**
   * Recomputes and durably projects coverage for one obligation.
   *
   * @remarks This internal reconciliation boundary returns whether projection
   * succeeded. It never mutates order meaning or payment state.
   */
  async reprojectOrderCoverage(orderId: string): Promise<boolean> {
    try {
      const facts = await this.repository.findCoverageFactsSystem(orderId);
      if (!facts.order) return false;
      const evaluation = evaluatePaymentCoverage({
        orderId: facts.order.id,
        tenantId: facts.order.tenantId,
        amountDue: {
          amountMinor: decimalStringToMinorUnits(facts.order.totalAmount, facts.order.currency),
          currency: facts.order.currency,
        },
        payments: facts.payments.map((payment) => ({
          id: payment.id,
          status: payment.status as PaymentView['status'],
          amount: { amountMinor: Number(payment.amountMinor), currency: payment.currency },
        })),
      });
      await this.reconciliation.publishPaymentCoverage(evaluation);
      return true;
    } catch (error) {
      this.logger.warn('Payment coverage reconciliation emission failed', {
        orderId,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  /** Emits an explicit coverage fact without allowing projection failure to rewrite payment truth. */
  private async emitOrderCoverage(orderId: string): Promise<void> {
    await this.reprojectOrderCoverage(orderId);
  }

  /**
   * Restricts provider browser-return targets to explicitly trusted storefront
   * origins. Provider callbacks are server-to-server and unaffected; these
   * URLs only control where the customer's browser may be sent after hosted
   * checkout, so arbitrary caller-supplied origins are rejected.
   */
  private assertCustomerNavigationUrlsAllowed(input: {
    returnUrl?: string;
    cancelUrl?: string;
  }): void {
    for (const [name, value] of [
      ['returnUrl', input.returnUrl],
      ['cancelUrl', input.cancelUrl],
    ] as const) {
      if (!value) continue;
      let parsed: URL;
      try {
        parsed = new URL(value);
      } catch {
        throw new BadRequestException(`${name} must be a valid URL`);
      }
      if (!['https:', 'http:'].includes(parsed.protocol)) {
        throw new BadRequestException(`${name} must use HTTP or HTTPS`);
      }
      if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') {
        throw new BadRequestException(`${name} must use HTTPS in production`);
      }
      if (!this.allowedCustomerNavigationOrigins().has(parsed.origin)) {
        throw new BadRequestException(`${name} origin is not an allowed storefront origin`);
      }
    }
  }

  /** Resolves trusted storefront origins for hosted-checkout browser returns. */
  private allowedCustomerNavigationOrigins(): Set<string> {
    const configured =
      process.env.PAYMENT_RETURN_ALLOWED_ORIGINS ??
      process.env.CORS_ORIGINS ??
      'http://localhost:3001,http://localhost:3002,http://localhost:3003,http://localhost:3007,http://localhost:3008,http://localhost:3009,http://localhost:5173,http://localhost:5174,http://localhost:5175';
    return new Set(
      configured
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)
        .map((origin) => new URL(origin).origin),
    );
  }

  /** Validates method, currency, and flow support against explicit provider capabilities. */
  private assertProviderCapabilities(
    provider: PaymentProviderPort,
    input: { method: PaymentMethod; currency: string; flow: 'direct' | 'session' },
  ): void {
    if (input.flow === 'direct' && !provider.capabilities.directPaymentIntents) {
      throw new BadRequestException(
        `Payment provider does not support direct payment intents: ${provider.name}`,
      );
    }
    if (input.flow === 'session' && !provider.capabilities.paymentSessions) {
      throw new BadRequestException(
        `Payment provider does not support payment sessions: ${provider.name}`,
      );
    }
    if (!provider.capabilities.methods.includes(input.method)) {
      throw new BadRequestException(
        `Payment provider does not support method ${input.method}: ${provider.name}`,
      );
    }
    if (!provider.capabilities.currencies.includes(input.currency)) {
      throw new BadRequestException(
        `Payment provider does not support currency ${input.currency}: ${provider.name}`,
      );
    }
  }

  /** Compares provider-native amount/currency evidence when present in the webhook payload. */
  private webhookFinancialFieldsMatch(
    webhook: PaymentProviderWebhook,
    amountMinor: number,
    currency: string,
  ): boolean {
    if (!webhook.payload || typeof webhook.payload !== 'object') return true;
    const payload = webhook.payload as Record<string, unknown>;
    const hasAmount = Object.hasOwn(payload, 'amount');
    const hasCurrency = Object.hasOwn(payload, 'currency');
    if (!hasAmount && !hasCurrency) return true;
    const rawAmount = payload.amount;
    const parsedAmount =
      typeof rawAmount === 'number' && Number.isSafeInteger(rawAmount)
        ? rawAmount
        : typeof rawAmount === 'string' && /^\d+$/.test(rawAmount)
          ? Number(rawAmount)
          : undefined;
    return parsedAmount === amountMinor && payload.currency === currency;
  }

  /** Validates server-side verification against the internal obligation and stored references. */
  private verificationMatches(
    verification: PaymentProviderVerificationResult | undefined,
    amountMinor: number,
    currency: string,
    providerReferences: Array<string | null | undefined>,
    merchantReference?: string,
  ): boolean {
    if (!verification) return true;
    if (verification.status !== 'success') return false;
    if (
      verification.amount.amountMinor !== amountMinor ||
      verification.amount.currency !== currency ||
      verification.currency !== currency
    ) {
      return false;
    }
    const expectedProviderReferences = providerReferences.filter(
      (reference): reference is string => typeof reference === 'string' && reference.length > 0,
    );
    if (
      verification.providerReference &&
      expectedProviderReferences.length > 0 &&
      !expectedProviderReferences.includes(verification.providerReference)
    ) {
      return false;
    }
    if (
      merchantReference &&
      verification.merchantReference &&
      verification.merchantReference !== merchantReference
    ) {
      return false;
    }
    return true;
  }

  private providerPayloadString(payload: unknown, key: string): string | undefined {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
    const value = (payload as Record<string, unknown>)[key];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }

  private providerFailureReason(
    webhook: PaymentProviderWebhook,
    fallback?: string,
  ): string | undefined {
    const reason =
      webhook.payload && typeof webhook.payload === 'object'
        ? (webhook.payload as Record<string, unknown>).reason
        : undefined;
    if (typeof reason === 'string' && reason.length > 0) {
      return (fallback ? `${fallback}: ${reason}` : reason).slice(0, 500);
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

  private toSessionResponse(
    session: {
      id: string;
      status: string;
      provider: string;
      metadata?: unknown;
      totalAmountMinor: bigint;
      currency: string;
      providerSessionReference: string | null;
      providerPayload?: unknown;
      createdAt: Date;
      splits: Array<{
        id: string;
        paymentSessionId: string;
        orderId: string;
        tenantId: string;
        amountMinor: bigint;
        currency: string;
        createdAt: Date;
      }>;
    },
    replay: boolean,
  ): CreatePaymentSessionResponse {
    return CreatePaymentSessionResponseSchema.parse({
      paymentSessionId: session.id,
      status: session.status,
      provider: session.provider,
      method: this.readPaymentMethod(session.metadata),
      totalAmount: { amountMinor: Number(session.totalAmountMinor), currency: session.currency },
      splits: session.splits.map((split) => ({
        id: split.id,
        paymentSessionId: split.paymentSessionId,
        orderId: split.orderId,
        tenantId: split.tenantId,
        amount: { amountMinor: Number(split.amountMinor), currency: split.currency },
        createdAt: split.createdAt.toISOString(),
      })),
      providerReference: session.providerSessionReference ?? undefined,
      clientAction: this.readClientAction(session.providerPayload),
      idempotentReplay: replay,
      createdAt: session.createdAt.toISOString(),
    });
  }

  private toSessionView(session: {
    id: string;
    customerId: string;
    status: string;
    provider: string;
    metadata?: unknown;
    totalAmountMinor: bigint;
    currency: string;
    providerSessionReference: string | null;
    providerPayload?: unknown;
    failureReason: string | null;
    createdAt: Date;
    updatedAt: Date;
    orders: Array<{ orderId: string }>;
    splits: Array<{
      id: string;
      paymentSessionId: string;
      orderId: string;
      tenantId: string;
      amountMinor: bigint;
      currency: string;
      createdAt: Date;
    }>;
  }): PaymentSessionView {
    return {
      id: session.id,
      customerId: session.customerId,
      status: session.status as PaymentSessionView['status'],
      provider: session.provider,
      method: this.readPaymentMethod(session.metadata),
      totalAmount: { amountMinor: Number(session.totalAmountMinor), currency: session.currency },
      orderIds: session.orders.map((order) => order.orderId),
      splits: session.splits.map((split) => ({
        id: split.id,
        paymentSessionId: split.paymentSessionId,
        orderId: split.orderId,
        tenantId: split.tenantId,
        amount: { amountMinor: Number(split.amountMinor), currency: split.currency },
        createdAt: split.createdAt.toISOString(),
      })),
      providerReference: session.providerSessionReference ?? undefined,
      clientAction: this.readClientAction(session.providerPayload),
      failureReason: session.failureReason ?? undefined,
      createdAt: session.createdAt.toISOString(),
      updatedAt: session.updatedAt.toISOString(),
    };
  }

  private toEscrowView(control: {
    id: string;
    paymentSessionId: string;
    paymentSplitId: string;
    tenantId: string;
    amountMinor: bigint;
    currency: string;
    status: string;
    resolution: string | null;
    resolutionReason: string | null;
    createdAt: Date;
    updatedAt: Date;
    resolvedAt: Date | null;
  }): EscrowControlView {
    return EscrowControlViewSchema.parse({
      id: control.id,
      paymentSessionId: control.paymentSessionId,
      paymentSplitId: control.paymentSplitId,
      tenantId: control.tenantId,
      amount: { amountMinor: Number(control.amountMinor), currency: control.currency },
      status: control.status,
      resolution: control.resolution ?? undefined,
      resolutionReason: control.resolutionReason ?? undefined,
      createdAt: control.createdAt.toISOString(),
      updatedAt: control.updatedAt.toISOString(),
      resolvedAt: control.resolvedAt?.toISOString(),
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
