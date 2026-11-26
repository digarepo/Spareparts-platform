import { describe, expect, it } from 'vitest';
import { ulid } from 'ulid';
import {
  assertEscrowResolutionPermitted,
  computePaymentSessionSplits,
  evaluatePaymentCoverage,
  sumPaymentSessionSplits,
} from '@spareparts/domains/payments';

describe('payment session domain semantics', () => {
  it('computes deterministic per-tenant splits and exact sums', () => {
    const tenantA = ulid();
    const tenantB = ulid();
    const obligations = [
      { orderId: ulid(), tenantId: tenantB, totalAmount: '25.50', currency: 'ETB' },
      { orderId: ulid(), tenantId: tenantA, totalAmount: '10', currency: 'ETB' },
    ];

    const first = computePaymentSessionSplits(obligations);
    const second = computePaymentSessionSplits([...obligations].reverse());
    expect(first).toEqual(second);
    expect(sumPaymentSessionSplits(first)).toBe(3550);
    expect(first.map((split) => split.tenantId)).toEqual(
      [...first.map((split) => split.tenantId)].sort(),
    );
  });

  it('rejects duplicate tenant obligations and mixed currencies', () => {
    const tenantId = ulid();
    expect(() =>
      computePaymentSessionSplits([
        { orderId: ulid(), tenantId, totalAmount: '1', currency: 'ETB' },
        { orderId: ulid(), tenantId, totalAmount: '2', currency: 'ETB' },
      ]),
    ).toThrow(/Duplicate tenant/);
    expect(() =>
      computePaymentSessionSplits([
        { orderId: ulid(), tenantId: ulid(), totalAmount: '1', currency: 'ETB' },
        { orderId: ulid(), tenantId: ulid(), totalAmount: '2', currency: 'USD' },
      ]),
    ).toThrow(/one currency/);
  });

  it('evaluates explicit coverage without inferring order meaning', () => {
    const paymentId = ulid();
    const evaluation = evaluatePaymentCoverage({
      orderId: ulid(),
      tenantId: ulid(),
      amountDue: { amountMinor: 1000, currency: 'ETB' },
      payments: [
        { id: paymentId, status: 'succeeded', amount: { amountMinor: 1000, currency: 'ETB' } },
        { id: ulid(), status: 'failed', amount: { amountMinor: 1000, currency: 'ETB' } },
      ],
      evaluatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    expect(evaluation.coverageStatus).toBe('complete');
    expect(evaluation.amountCovered.amountMinor).toBe(1000);
    expect(evaluation.contributingPaymentIds).toEqual([paymentId]);
  });

  it('denies tenant-controlled escrow resolution by default', () => {
    expect(() =>
      assertEscrowResolutionPermitted({
        actorScope: 'tenant',
        action: 'release',
        status: 'in_escrow',
      }),
    ).toThrow(/cannot perform/);
    expect(() =>
      assertEscrowResolutionPermitted({
        actorScope: 'platform',
        action: 'release',
        status: 'released',
      }),
    ).toThrow(/cannot be resolved again/);
    expect(() =>
      assertEscrowResolutionPermitted({
        actorScope: 'platform',
        action: 'release',
        status: 'in_escrow',
      }),
    ).not.toThrow();
  });
});
