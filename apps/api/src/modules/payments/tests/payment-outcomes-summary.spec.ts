import { describe, it, expect } from 'vitest';
import { PaymentsService } from '../payments.service';
import type { PaymentRepository } from '../payment.repository';

/**
 * Per-order payment outcome derivation.
 *
 * @remarks
 * The merchant outcomes summary counts each order once, by its payment
 * outcome, never once per payment row. A customer who retries after a
 * failure produces multiple payment rows for one order outcome, and the
 * buckets must not double-count the episodes.
 */
describe('PaymentsService tenant outcome derivation', () => {
  function serviceWith(orderPayments: Array<{ orderId: string; status: string }>) {
    const repository = {
      summarizeTenantPaymentOutcomes: async () => ({ orderPayments, failureReasons: [] }),
    };
    const service = new PaymentsService(
      undefined as never,
      repository as unknown as PaymentRepository,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
    );
    return service;
  }

  it('counts an order once in paid when a retry succeeded after failures', async () => {
    const service = serviceWith([
      { orderId: 'order-1', status: 'failed' },
      { orderId: 'order-1', status: 'failed' },
      { orderId: 'order-1', status: 'succeeded' },
    ]);
    const summary = await service.summarizeTenantPaymentOutcomes('tenant-1');
    expect(summary.counts).toEqual({ paid: 1, unpaid: 0, failed: 0, refunded: 0 });
  });

  it('counts an order once in failed when every episode ended terminally', async () => {
    const service = serviceWith([
      { orderId: 'order-1', status: 'failed' },
      { orderId: 'order-1', status: 'expired' },
    ]);
    const summary = await service.summarizeTenantPaymentOutcomes('tenant-1');
    expect(summary.counts).toEqual({ paid: 0, unpaid: 0, failed: 1, refunded: 0 });
  });

  it('counts covering states authorized and held as paid', async () => {
    const service = serviceWith([
      { orderId: 'order-1', status: 'authorized' },
      { orderId: 'order-2', status: 'held' },
    ]);
    const summary = await service.summarizeTenantPaymentOutcomes('tenant-1');
    expect(summary.counts).toEqual({ paid: 2, unpaid: 0, failed: 0, refunded: 0 });
  });

  it('counts a refund outcome only when no covering payment exists', async () => {
    const service = serviceWith([
      { orderId: 'order-1', status: 'refunded' },
      { orderId: 'order-2', status: 'refunded' },
      { orderId: 'order-2', status: 'succeeded' },
    ]);
    const summary = await service.summarizeTenantPaymentOutcomes('tenant-1');
    expect(summary.counts).toEqual({ paid: 1, unpaid: 0, failed: 0, refunded: 1 });
  });

  it('counts pending or processing episodes as unpaid', async () => {
    const service = serviceWith([
      { orderId: 'order-1', status: 'pending' },
      { orderId: 'order-2', status: 'processing' },
      { orderId: 'order-3', status: 'failed' },
      { orderId: 'order-3', status: 'processing' },
    ]);
    const summary = await service.summarizeTenantPaymentOutcomes('tenant-1');
    expect(summary.counts).toEqual({ paid: 0, unpaid: 3, failed: 0, refunded: 0 });
  });

  it('keeps outcomes independent across orders', async () => {
    const service = serviceWith([
      { orderId: 'order-1', status: 'succeeded' },
      { orderId: 'order-2', status: 'failed' },
      { orderId: 'order-2', status: 'failed' },
      { orderId: 'order-3', status: 'pending' },
    ]);
    const summary = await service.summarizeTenantPaymentOutcomes('tenant-1');
    expect(summary.counts).toEqual({ paid: 1, unpaid: 1, failed: 1, refunded: 0 });
  });
});
