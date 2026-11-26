import { describe, expect, it } from 'vitest';
import { ulid } from 'ulid';
import {
  CreatePaymentIntentRequestSchema,
  decimalStringToMinorUnits,
  isValidPaymentAttemptStatusTransition,
  isValidPaymentStatusTransition,
  MoneyMinorSchema,
  PaymentProviderWebhookSchema,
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
