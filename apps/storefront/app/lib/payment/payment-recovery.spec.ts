import { describe, expect, it } from 'vitest';

import type { PaymentView } from '../contracts/payment.views';
import { PaymentViewSchema } from '../contracts/payment.views';
import { canRetryPayment, hasUncertainOutcome, paymentStatusMessage } from './payment-recovery';

function payment(status: PaymentView['status'], attemptStatus = 'completed'): PaymentView {
  return {
    id: '01J2QZK1X7Y8Z9A2B3C4D5E6F7',
    orderId: '01J2QZK1X7Y8Z9A2B3C4D5E6F8',
    tenantId: '01J2QZK1X7Y8Z9A2B3C4D5E6F9',
    customerId: 'guest:test',
    status,
    provider: 'sandbox',
    method: 'bank_transfer',
    amount: { amountMinor: 10000, currency: 'ETB' },
    attempts: [
      {
        id: '01J2QZK1X7Y8Z9A2B3C4D5E6FA',
        paymentId: '01J2QZK1X7Y8Z9A2B3C4D5E6F7',
        status: attemptStatus as PaymentView['attempts'][number]['status'],
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('payment recovery semantics', () => {
  it('allows retry only after a terminal non-success payment outcome', () => {
    expect(canRetryPayment(payment('failed', 'failed'))).toBe(true);
    expect(canRetryPayment(payment('expired', 'failed'))).toBe(true);
    expect(canRetryPayment(payment('processing', 'processing'))).toBe(false);
    expect(canRetryPayment(payment('succeeded', 'completed'))).toBe(false);
  });

  it('does not blindly retry uncertain timeout outcomes', () => {
    const timedOut = payment('processing', 'timeout');
    expect(hasUncertainOutcome(timedOut)).toBe(true);
    expect(canRetryPayment(timedOut)).toBe(false);
  });

  it('does not treat a timeout as uncertain after definitive payment failure', () => {
    const definitivelyFailed = payment('failed', 'timeout');
    expect(hasUncertainOutcome(definitivelyFailed)).toBe(false);
    expect(canRetryPayment(definitivelyFailed)).toBe(true);
  });

  it('states failure without implying order cancellation', () => {
    const message = paymentStatusMessage(payment('failed', 'failed'));
    expect(message).toContain('order still exists');
    expect(message).not.toContain('order was cancelled');
  });

  it('accepts customer-safe payment views with method and opaque client action', () => {
    const parsed = PaymentViewSchema.safeParse({
      ...payment('processing', 'processing'),
      attempts: [
        {
          ...payment('processing', 'processing').attempts[0],
          clientAction: { type: 'instructions', instructions: 'Use the provider instructions.' },
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });
});
