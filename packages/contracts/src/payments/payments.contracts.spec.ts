import { describe, expect, it } from 'vitest';
import { ulid } from 'ulid';
import {
  CreatePaymentIntentRequestSchema,
  decimalStringToMinorUnits,
  isValidPaymentAttemptStatusTransition,
  isValidPaymentStatusTransition,
  MoneyMinorSchema,
  CreatePaymentSessionRequestSchema,
  EscrowControlViewSchema,
  PaymentCoverageEvaluationSchema,
  PaymentCoverageProjectionViewSchema,
  PaymentProviderWebhookSchema,
  PaymentReconciliationRunRequestSchema,
  PaymentReconciliationRunResponseSchema,
  ResolveEscrowRequestSchema,
} from './index';

describe('payment contracts', () => {
  it('accepts minor-unit money and rejects unsafe amounts', () => {
    expect(MoneyMinorSchema.safeParse({ amountMinor: 12500, currency: 'ETB' }).success).toBe(true);
    expect(MoneyMinorSchema.safeParse({ amountMinor: 12.5, currency: 'ETB' }).success).toBe(false);
    expect(MoneyMinorSchema.safeParse({ amountMinor: 0, currency: 'ETB' }).success).toBe(false);
    expect(MoneyMinorSchema.safeParse({ amountMinor: 1, currency: 'etb' }).success).toBe(false);
  });

  it('converts decimal order snapshots to exact minor units', () => {
    expect(decimalStringToMinorUnits('250', 'ETB')).toBe(25000);
    expect(decimalStringToMinorUnits('250.05', 'ETB')).toBe(25005);
    expect(() => decimalStringToMinorUnits('250.001', 'ETB')).toThrow(/precision/);
    expect(() => decimalStringToMinorUnits('-1', 'ETB')).toThrow(/Invalid/);
    expect(() => decimalStringToMinorUnits('1', 'XXX')).toThrow(/Unsupported/);
  });

  it('validates obligation-scoped payment intent requests', () => {
    const result = CreatePaymentIntentRequestSchema.safeParse({
      orderId: ulid(),
      tenantId: ulid(),
      method: 'mobile_money',
      idempotencyKey: 'checkout-payment-1',
    });
    expect(result.success).toBe(true);
  });

  it('rejects payment intent requests without explicit tenant obligation scope', () => {
    const result = CreatePaymentIntentRequestSchema.safeParse({
      orderId: ulid(),
      method: 'mobile_money',
    });
    expect(result.success).toBe(false);
  });

  it('enforces closed lifecycle transitions', () => {
    expect(isValidPaymentStatusTransition('pending', 'processing')).toBe(true);
    expect(isValidPaymentStatusTransition('failed', 'processing')).toBe(false);
    expect(isValidPaymentAttemptStatusTransition('initiated', 'processing')).toBe(true);
    expect(isValidPaymentAttemptStatusTransition('failed', 'processing')).toBe(false);
  });

  it('validates payment session requests and rejects duplicate obligations', () => {
    const orderIds = [ulid(), ulid()];
    expect(
      CreatePaymentSessionRequestSchema.safeParse({
        orderIds,
        method: 'mobile_money',
        idempotencyKey: 'session-key-1',
      }).success,
    ).toBe(true);
    expect(
      CreatePaymentSessionRequestSchema.safeParse({
        orderIds: [orderIds[0], orderIds[0]],
        method: 'mobile_money',
      }).success,
    ).toBe(false);
  });

  it('validates explicit coverage evaluation shape and closed status', () => {
    const result = PaymentCoverageEvaluationSchema.safeParse({
      orderId: ulid(),
      tenantId: ulid(),
      amountDue: { amountMinor: 10000, currency: 'ETB' },
      amountCovered: { amountMinor: 10000, currency: 'ETB' },
      coverageStatus: 'complete',
      contributingPaymentIds: [ulid()],
      evaluatedAt: new Date().toISOString(),
    });
    expect(result.success).toBe(true);
  });

  it('validates durable coverage projection operations views', () => {
    const result = PaymentCoverageProjectionViewSchema.safeParse({
      orderId: ulid(),
      tenantId: ulid(),
      customerId: `guest:${ulid()}`,
      amountDue: { amountMinor: 10000, currency: 'ETB' },
      amountCovered: { amountMinor: 0, currency: 'ETB' },
      coverageStatus: 'insufficient',
      contributingPaymentIds: [],
      evaluatedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    expect(result.success).toBe(true);
  });

  it('validates escrow control and platform resolution command contracts', () => {
    const escrow = {
      id: ulid(),
      paymentSessionId: ulid(),
      paymentSplitId: ulid(),
      tenantId: ulid(),
      amount: { amountMinor: 10000, currency: 'ETB' },
      status: 'in_escrow',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    expect(EscrowControlViewSchema.safeParse(escrow).success).toBe(true);
    expect(
      ResolveEscrowRequestSchema.safeParse({
        reason: 'fulfillment_completed',
        idempotencyKey: 'escrow-release-1',
      }).success,
    ).toBe(true);
  });

  it('validates bounded reconciliation requests and operator-safe responses', () => {
    expect(
      PaymentReconciliationRunRequestSchema.safeParse({
        olderThanMinutes: 5,
        limit: 25,
        provider: 'chapa',
      }).success,
    ).toBe(true);
    expect(PaymentReconciliationRunRequestSchema.safeParse({ limit: 101 }).success).toBe(false);

    const response = PaymentReconciliationRunResponseSchema.safeParse({
      scanned: 1,
      reconciled: 1,
      pending: 0,
      mismatched: 0,
      skipped: 0,
      duplicates: 0,
      errors: 0,
      items: [
        {
          targetType: 'provider_event',
          paymentSessionId: ulid(),
          provider: 'telebirr',
          providerEventId: 'evt-reconciliation-test',
          providerReference: 'S01JTESTREFERENCE',
          outcome: 'reconciled',
          paymentStatus: 'succeeded',
        },
      ],
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    });
    expect(response.success).toBe(true);

    const projectionRepair = PaymentReconciliationRunResponseSchema.safeParse({
      scanned: 1,
      reconciled: 1,
      pending: 0,
      mismatched: 0,
      skipped: 0,
      duplicates: 0,
      errors: 0,
      items: [
        {
          targetType: 'coverage_projection',
          orderId: ulid(),
          outcome: 'reconciled',
        },
      ],
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    });
    expect(projectionRepair.success).toBe(true);
  });

  it('accepts provider webhook envelopes without trusting signature data in payload', () => {
    const result = PaymentProviderWebhookSchema.safeParse({
      provider: 'sandbox',
      providerEventId: 'evt-1',
      eventType: 'payment.failed',
      occurredAt: new Date().toISOString(),
      paymentAttemptId: ulid(),
      payload: { outcome: 'failed' },
    });
    expect(result.success).toBe(true);
  });
});
