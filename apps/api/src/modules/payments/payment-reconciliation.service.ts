import { Injectable, Logger } from '@nestjs/common';
import {
  getReconciliationDefaults,
  RECONCILIATION_MAX_BATCH_SIZE,
} from '../../policy/operational-policies';
import { createHash } from 'node:crypto';
import {
  PaymentProviderWebhookSchema,
  PaymentReconciliationRunRequestSchema,
  PaymentReconciliationRunResponseSchema,
  type PaymentProviderWebhook,
  type PaymentReconciliationItem,
  type PaymentReconciliationRunResponse,
  type PaymentStatus,
} from '@spareparts/contracts/payments';
import { mapProviderEventType } from '@spareparts/domains/payments';
import type {
  PaymentProviderPort,
  PaymentProviderVerificationResult,
} from '@spareparts/domains/payments';
import { PaymentRepository } from './payment.repository';
import { PaymentsService } from './payments.service';
import { PaymentProviderRegistry } from './providers/payment-provider.registry';

interface ReconciliationPaymentTarget {
  kind: 'payment';
  id: string;
  orderId: string;
  status: string;
  provider: string;
  amountMinor: bigint;
  currency: string;
  updatedAt: Date;
  attempts: Array<{
    id: string;
    status: string;
    providerIntentId: string | null;
    providerPaymentId: string | null;
    providerPayload: unknown;
  }>;
}

interface ReconciliationSessionTarget {
  kind: 'payment_session';
  id: string;
  status: string;
  provider: string;
  totalAmountMinor: bigint;
  currency: string;
  providerSessionReference: string | null;
  providerPayload: unknown;
  updatedAt: Date;
  orders: Array<{ orderId: string }>;
}

type ReconciliationTarget = ReconciliationPaymentTarget | ReconciliationSessionTarget;

/**
 * Provider-aware payment reconciliation runner.
 *
 * @remarks This service never guesses financial outcome from elapsed time. It
 * queries the provider's authenticated server-side verification API, validates
 * amount/currency/reference evidence against the internal obligation, persists
 * verification evidence in the append-only provider-event inbox, and then reuses
 * the same transition machinery as signed webhook processing.
 */
@Injectable()
export class PaymentReconciliationService {
  private readonly logger = new Logger(PaymentReconciliationService.name);

  constructor(
    private readonly repository: PaymentRepository,
    private readonly providers: PaymentProviderRegistry,
    private readonly payments: PaymentsService,
  ) {}

  /** Runs one bounded, operator-triggered reconciliation pass. */
  async run(body: unknown): Promise<PaymentReconciliationRunResponse> {
    const startedAt = new Date();
    const request = PaymentReconciliationRunRequestSchema.parse(body ?? {});
    if (this.providers.paymentsDisabled()) {
      // Disabled mode performs no provider verification calls and no payment
      // state mutation. Pending records are preserved untouched for a later
      // pass once a real provider is configured.
      this.logger.log('Skipping provider reconciliation because payments are disabled');
      return PaymentReconciliationRunResponseSchema.parse({
        scanned: 0,
        reconciled: 0,
        pending: 0,
        mismatched: 0,
        skipped: 0,
        duplicates: 0,
        errors: 0,
        items: [],
        startedAt: startedAt.toISOString(),
        completedAt: new Date().toISOString(),
      });
    }
    const defaults = getReconciliationDefaults();
    const olderThanMinutes = request.olderThanMinutes ?? defaults.olderThanMinutes;
    const limit = request.limit ?? defaults.limit;
    const boundedLimit = Math.max(1, Math.min(RECONCILIATION_MAX_BATCH_SIZE, limit));
    if (request.provider) this.providers.get(request.provider);
    const cutoff = new Date(startedAt.getTime() - Math.max(0, olderThanMinutes) * 60_000);

    const interruptedEvents = await this.repository.findReceivedProviderEvents({
      before: cutoff,
      limit: boundedLimit,
      provider: request.provider,
    });
    const items: PaymentReconciliationItem[] = [];
    for (const event of interruptedEvents) {
      items.push(await this.reprocessInterruptedEvent(event));
    }

    const [payments, sessions] = await Promise.all([
      this.repository.findPaymentsAwaitingReconciliation({
        before: cutoff,
        limit: boundedLimit,
        provider: request.provider,
      }),
      this.repository.findSessionsAwaitingReconciliation({
        before: cutoff,
        limit: boundedLimit,
        provider: request.provider,
      }),
    ]);
    const targets: ReconciliationTarget[] = [
      ...payments.map((payment) => ({ ...payment, kind: 'payment' as const })),
      ...sessions.map((session) => ({ ...session, kind: 'payment_session' as const })),
    ]
      .sort((left, right) => left.updatedAt.getTime() - right.updatedAt.getTime())
      .slice(0, boundedLimit);

    for (const target of targets) {
      const item = await this.reconcileTarget(target);
      items.push(item);
    }

    // Durable coverage is a convergent projection. Repair missing/stale rows
    // in the same bounded pass so a transient projection write failure cannot
    // permanently strand an otherwise correct financial fact.
    const staleCoverageOrders = await this.repository.findOrdersRequiringCoverageProjection({
      limit: boundedLimit,
      ...(request.provider ? { provider: request.provider } : {}),
    });
    for (const { orderId } of staleCoverageOrders) {
      const repaired = await this.payments.reprojectOrderCoverage(orderId);
      items.push({
        targetType: 'coverage_projection',
        orderId,
        outcome: repaired ? 'reconciled' : 'error',
        message: repaired
          ? 'Durable payment coverage projection converged'
          : 'Durable payment coverage projection could not be converged',
      });
    }

    // Buyer receipt confirmation is the explicit policy signal for escrow
    // release. Sweep confirmed orders here as well so a crash between writing
    // the immutable confirmation and resolving escrow cannot strand funds.
    const awaitingEscrowRelease = await this.repository.findReceiptConfirmedEscrowsAwaitingRelease({
      limit: boundedLimit,
    });
    for (const escrow of awaitingEscrowRelease) {
      items.push(await this.reconcileReceiptConfirmedEscrow(escrow));
    }

    return PaymentReconciliationRunResponseSchema.parse({
      scanned: items.length,
      reconciled: items.filter((item) => item.outcome === 'reconciled').length,
      pending: items.filter((item) => item.outcome === 'pending').length,
      mismatched: items.filter((item) => item.outcome === 'mismatched').length,
      skipped: items.filter((item) => item.outcome === 'skipped').length,
      duplicates: items.filter((item) => item.outcome === 'duplicate').length,
      errors: items.filter((item) => item.outcome === 'error').length,
      items,
      startedAt: startedAt.toISOString(),
      completedAt: new Date().toISOString(),
    });
  }

  /** Reconciles one unresolved escrow after explicit buyer receipt confirmation. */
  private async reconcileReceiptConfirmedEscrow(escrow: {
    id: string;
    paymentSplit: {
      orderId: string;
      order: { buyerReceiptConfirmation: { id: string } | null };
    };
  }): Promise<PaymentReconciliationItem> {
    const confirmationId = escrow.paymentSplit.order.buyerReceiptConfirmation?.id;
    const base: PaymentReconciliationItem = {
      targetType: 'escrow_resolution',
      orderId: escrow.paymentSplit.orderId,
      outcome: 'error',
    };
    if (!confirmationId) {
      return { ...base, outcome: 'skipped', message: 'Receipt confirmation absent' };
    }
    try {
      const result = await this.payments.resolveEscrow({
        escrowId: escrow.id,
        action: 'release',
        actorId: 'buyer-receipt-reconciliation',
        body: {
          reason: 'fulfillment_completed',
          idempotencyKey: `buyer-receipt-${confirmationId}`,
          note: 'Reconciled after immutable buyer receipt confirmation',
        },
      });
      return {
        ...base,
        outcome: result.idempotentReplay ? 'duplicate' : 'reconciled',
        message: result.idempotentReplay
          ? 'Escrow release was already applied for this receipt confirmation'
          : 'Escrow released after buyer receipt confirmation',
      };
    } catch (error) {
      this.logger.warn('Receipt-confirmed escrow release reconciliation failed', {
        escrowId: escrow.id,
        orderId: escrow.paymentSplit.orderId,
        error: error instanceof Error ? error.message : String(error),
      });
      return { ...base, message: 'Escrow release reconciliation failed safely' };
    }
  }

  /** Reprocesses one webhook/inbox row whose original synchronous processing was interrupted. */
  private async reprocessInterruptedEvent(event: {
    id: string;
    provider: string;
    providerEventId: string;
    paymentId: string | null;
    paymentSessionId: string | null;
    rawPayload: unknown;
  }): Promise<PaymentReconciliationItem> {
    const base: PaymentReconciliationItem = {
      targetType: 'provider_event',
      provider: event.provider,
      providerEventId: event.providerEventId,
      ...(event.paymentId ? { paymentId: event.paymentId } : {}),
      ...(event.paymentSessionId ? { paymentSessionId: event.paymentSessionId } : {}),
      outcome: 'error',
    };
    const parsed = PaymentProviderWebhookSchema.safeParse(event.rawPayload);
    if (!parsed.success) {
      const message = 'Interrupted provider inbox row does not contain a valid webhook envelope';
      await this.repository.markProviderEventFailed(event.id, message);
      return { ...base, message };
    }
    const webhook: PaymentProviderWebhook = parsed.data;
    if (webhook.provider !== event.provider) {
      const message = 'Interrupted provider inbox row provider does not match its envelope';
      await this.repository.markProviderEventFailed(event.id, message);
      return { ...base, message };
    }

    let verification: PaymentProviderVerificationResult | undefined;
    const transition = mapProviderEventType(webhook.eventType);
    if (transition?.paymentStatus === 'succeeded') {
      try {
        const provider = this.providers.get(event.provider);
        if (provider.verifyPayment) {
          if (!webhook.providerReference) {
            const message = 'Successful inbox event omitted a provider payment reference';
            await this.repository.markProviderEventFailed(event.id, message);
            return { ...base, message };
          }
          verification = await provider.verifyPayment(webhook.providerReference);
          if (verification.status !== 'success') {
            return {
              ...base,
              outcome: verification.status === 'pending' ? 'pending' : 'mismatched',
              message:
                'Server-side provider verification no longer confirms the interrupted success event',
            };
          }
        }
      } catch (error) {
        this.logger.warn('Interrupted inbox success re-verification failed', {
          provider: event.provider,
          providerEventId: event.providerEventId,
          error: error instanceof Error ? error.message : String(error),
        });
        return {
          ...base,
          message: 'Interrupted success event could not be re-verified with the provider',
        };
      }
    }

    try {
      await this.payments.processVerifiedReconciliationEvent(webhook, event.id, verification);
    } catch (error) {
      this.logger.warn('Interrupted provider inbox row could not be reprocessed', {
        provider: event.provider,
        providerEventId: event.providerEventId,
        error: error instanceof Error ? error.message : String(error),
      });
      return { ...base, message: 'Interrupted provider event could not be reprocessed safely' };
    }

    return {
      ...base,
      outcome: 'reconciled',
      ...(transition ? { paymentStatus: transition.paymentStatus } : {}),
      message: transition
        ? 'Interrupted provider event reprocessed'
        : 'Interrupted provider observation marked processed',
    };
  }

  private async reconcileTarget(target: ReconciliationTarget): Promise<PaymentReconciliationItem> {
    const base = this.baseItem(target);
    let provider: PaymentProviderPort;
    try {
      provider = this.providers.get(target.provider);
    } catch (error) {
      return {
        ...base,
        outcome: 'error',
        message: error instanceof Error ? error.message.slice(0, 500) : 'Provider lookup failed',
      };
    }
    if (!provider.verifyPayment) {
      return {
        ...base,
        outcome: 'skipped',
        message: 'Provider does not expose server-side payment verification',
      };
    }

    const reference = this.referenceForTarget(target);
    if (!reference) {
      return {
        ...base,
        outcome: 'skipped',
        message: 'Payment has no provider reference available for verification',
      };
    }

    let verification: PaymentProviderVerificationResult;
    try {
      verification = await provider.verifyPayment(reference);
    } catch (error) {
      this.logger.warn('Provider reconciliation verification request failed', {
        targetType: target.kind,
        targetId: target.id,
        provider: provider.name,
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        ...base,
        providerReference: reference,
        outcome: 'error',
        message: 'Provider verification request failed',
      };
    }

    const mismatch = this.verificationMismatch(target, verification, reference);
    if (mismatch) {
      this.logger.warn('Provider reconciliation evidence mismatch', {
        targetType: target.kind,
        targetId: target.id,
        provider: provider.name,
        mismatch,
      });
      return {
        ...base,
        providerReference: reference,
        outcome: 'mismatched',
        message: mismatch,
      };
    }

    if (verification.status === 'pending') {
      return {
        ...base,
        providerReference: reference,
        outcome: 'pending',
        message: 'Provider verification remains pending; payment state preserved',
      };
    }

    const eventType = this.reconciledEventType(verification);
    const paymentStatus: PaymentStatus =
      eventType === 'payment.succeeded'
        ? 'succeeded'
        : eventType === 'payment.cancelled'
          ? 'cancelled'
          : 'failed';
    const providerEventId = this.reconciliationEventId(target, reference, eventType);
    const webhook = PaymentProviderWebhookSchema.parse({
      provider: provider.name,
      providerEventId,
      eventType,
      occurredAt: new Date().toISOString(),
      ...(target.kind === 'payment'
        ? { paymentId: target.id, paymentAttemptId: target.attempts[0]?.id }
        : { paymentSessionId: target.id }),
      providerReference: reference,
      payload: {
        source: 'server_side_verification',
        amount: this.targetAmountMinor(target),
        currency: target.currency,
        verificationStatus: verification.status,
        providerStatus: this.rawVerificationStatus(verification),
        reason: this.verificationReason(verification),
        verification: verification.rawPayload ?? null,
      },
    });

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
    if (!inbox.id) {
      return {
        ...base,
        providerReference: reference,
        providerEventId,
        outcome: 'error',
        message: 'Reconciliation evidence collided with an unreadable inbox event',
      };
    }

    try {
      await this.payments.processVerifiedReconciliationEvent(
        webhook,
        inbox.id,
        verification.status === 'success' ? verification : undefined,
      );
    } catch (error) {
      this.logger.warn('Verified reconciliation transition failed', {
        targetType: target.kind,
        targetId: target.id,
        provider: provider.name,
        providerEventId,
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        ...base,
        providerReference: reference,
        providerEventId,
        outcome: 'error',
        message: 'Verified provider outcome could not be applied safely',
      };
    }

    this.logger.log('Payment reconciled from server-side provider evidence', {
      targetType: target.kind,
      targetId: target.id,
      provider: provider.name,
      providerEventId,
      paymentStatus,
      duplicateEvidence: inbox.duplicate,
    });
    return {
      ...base,
      providerReference: reference,
      providerEventId,
      outcome: inbox.duplicate ? 'duplicate' : 'reconciled',
      paymentStatus,
      message: inbox.duplicate
        ? 'Verification evidence already existed; transition was reapplied safely'
        : 'Definitive provider verification applied',
    };
  }

  private baseItem(
    target: ReconciliationTarget,
  ): Pick<PaymentReconciliationItem, 'targetType' | 'paymentId' | 'paymentSessionId' | 'provider'> {
    return target.kind === 'payment'
      ? { targetType: 'payment', paymentId: target.id, provider: target.provider }
      : {
          targetType: 'payment_session',
          paymentSessionId: target.id,
          provider: target.provider,
        };
  }

  private referenceForTarget(target: ReconciliationTarget): string | undefined {
    if (target.kind === 'payment') {
      const attempt = target.attempts[0];
      return (
        attempt?.providerPaymentId ??
        attempt?.providerIntentId ??
        this.payloadString(attempt?.providerPayload, 'merchantReference')
      );
    }
    return (
      target.providerSessionReference ??
      this.payloadString(target.providerPayload, 'merchantReference')
    );
  }

  private verificationMismatch(
    target: ReconciliationTarget,
    verification: PaymentProviderVerificationResult,
    queriedReference: string,
  ): string | undefined {
    const amountMinor = this.targetAmountMinor(target);
    if (
      verification.amount.amountMinor !== amountMinor ||
      verification.amount.currency !== target.currency ||
      verification.currency !== target.currency
    ) {
      return 'Provider verification amount or currency does not match the internal obligation';
    }

    const expectedReferences = new Set<string>([queriedReference]);
    if (target.kind === 'payment') {
      const attempt = target.attempts[0];
      for (const reference of [attempt?.providerPaymentId, attempt?.providerIntentId]) {
        if (reference) expectedReferences.add(reference);
      }
      const merchantReference = this.payloadString(attempt?.providerPayload, 'merchantReference');
      if (merchantReference) expectedReferences.add(merchantReference);
      if (
        merchantReference &&
        verification.merchantReference &&
        verification.merchantReference !== merchantReference
      ) {
        return 'Provider verification merchant reference does not match the payment attempt';
      }
    } else {
      if (target.providerSessionReference) expectedReferences.add(target.providerSessionReference);
      const merchantReference = this.payloadString(target.providerPayload, 'merchantReference');
      if (merchantReference) expectedReferences.add(merchantReference);
      if (
        merchantReference &&
        verification.merchantReference &&
        verification.merchantReference !== merchantReference
      ) {
        return 'Provider verification merchant reference does not match the payment session';
      }
    }

    if (verification.providerReference && !expectedReferences.has(verification.providerReference)) {
      return 'Provider verification reference does not match the internal payment reference';
    }
    if (verification.merchantReference && !expectedReferences.has(verification.merchantReference)) {
      return 'Provider verification merchant reference is unknown to this platform';
    }
    return undefined;
  }

  private reconciledEventType(verification: PaymentProviderVerificationResult): string {
    if (verification.status === 'success') return 'payment.succeeded';
    const status = this.rawVerificationStatus(verification)?.toLowerCase() ?? '';
    return status.includes('cancel') || status.includes('void')
      ? 'payment.cancelled'
      : 'payment.failed';
  }

  private reconciliationEventId(
    target: ReconciliationTarget,
    reference: string,
    eventType: string,
  ): string {
    const digest = createHash('sha256')
      .update([target.provider, target.kind, target.id, reference, eventType].join('|'))
      .digest('hex');
    return `verify_${digest}`;
  }

  private targetAmountMinor(target: ReconciliationTarget): number {
    return Number(target.kind === 'payment' ? target.amountMinor : target.totalAmountMinor);
  }

  private rawVerificationStatus(
    verification: PaymentProviderVerificationResult,
  ): string | undefined {
    const payload = verification.rawPayload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
    for (const key of ['status', 'trade_status', 'tradeStatus', 'order_status', 'orderStatus']) {
      const value = (payload as Record<string, unknown>)[key];
      if (typeof value === 'string' && value.length > 0) return value;
    }
    return undefined;
  }

  private verificationReason(verification: PaymentProviderVerificationResult): string | undefined {
    const payload = verification.rawPayload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
    for (const key of ['reason', 'message', 'error', 'failure_reason', 'failureReason']) {
      const value = (payload as Record<string, unknown>)[key];
      if (typeof value === 'string' && value.length > 0) return value.slice(0, 300);
    }
    return undefined;
  }

  private payloadString(payload: unknown, key: string): string | undefined {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
    const value = (payload as Record<string, unknown>)[key];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }
}
