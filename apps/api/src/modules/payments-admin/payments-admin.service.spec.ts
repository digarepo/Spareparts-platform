import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { generateULID } from '@spareparts/contracts';
import type { AuthService } from '../../auth/auth.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { PaymentsAdminService } from './payments-admin.service';

const platform = { accountId: 'staff-account', scope: 'platform' } as AuthContext;

function fixture(permissions: string[] = []) {
  const getAuthorizationContext = vi.fn().mockResolvedValue({ permissions });
  const payment = { groupBy: vi.fn().mockResolvedValue([]) };
  const paymentProviderEvent = {
    groupBy: vi.fn().mockResolvedValue([]),
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn(),
  };
  const orderPaymentCollection = {
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn(),
  };
  return {
    service: new PaymentsAdminService(
      { getAuthorizationContext } as unknown as AuthService,
      {
        db: { payment, paymentProviderEvent, orderPaymentCollection },
      } as unknown as PrismaService,
    ),
    payment,
    paymentProviderEvent,
    orderPaymentCollection,
  };
}

function providerEventRow(overrides: Record<string, unknown> = {}) {
  return {
    id: generateULID(),
    provider: 'sandbox',
    providerEventId: 'evt_raw_secret_provider_id',
    eventType: 'payment.completed',
    occurredAt: new Date('2026-11-30T10:00:00.000Z'),
    receivedAt: new Date('2026-11-30T10:00:01.000Z'),
    rawPayload: { pan: '4111111111111111', customerEmail: 'payer@example.com' },
    paymentId: null,
    paymentAttemptId: null,
    paymentSessionId: null,
    processingStatus: 'processed',
    processingError: null,
    createdAt: new Date('2026-11-30T10:00:01.000Z'),
    updatedAt: new Date('2026-11-30T10:00:02.000Z'),
    ...overrides,
  };
}

describe('PaymentsAdminService', () => {
  it('returns aggregate metrics for view:payments actors', async () => {
    const { service, payment, paymentProviderEvent } = fixture(['view:payments']);
    payment.groupBy
      .mockResolvedValueOnce([{ status: 'succeeded', _count: { _all: 3 } }])
      .mockResolvedValueOnce([{ provider: 'sandbox', _count: { _all: 3 } }])
      .mockResolvedValueOnce([
        { currency: 'ETB', _count: { _all: 2 }, _sum: { amountMinor: 125050n } },
      ]);
    paymentProviderEvent.groupBy.mockResolvedValue([
      { processingStatus: 'processed', _count: { _all: 5 } },
    ]);
    const metrics = await service.metrics({ window: '7d' }, platform);
    expect(metrics.window).toBe('7d');
    expect(metrics.payments).toEqual({
      total: 3,
      byStatus: [{ status: 'succeeded', count: 3 }],
      byProvider: [{ provider: 'sandbox', count: 3 }],
    });
    expect(metrics.succeededByCurrency).toEqual([{ currency: 'ETB', count: 2, amount: '1250.50' }]);
    expect(metrics.providerEvents.total).toBe(5);
  });

  it('rejects metrics for actors without view:payments', async () => {
    const { service, payment } = fixture([]);
    await expect(service.metrics({}, platform)).rejects.toBeInstanceOf(ForbiddenException);
    expect(payment.groupBy).not.toHaveBeenCalled();
  });

  it('enforces the event-list tier separately from metrics', async () => {
    const { service, paymentProviderEvent } = fixture(['view:payments']);
    await expect(service.listEvents({}, platform)).rejects.toBeInstanceOf(ForbiddenException);
    expect(paymentProviderEvent.findMany).not.toHaveBeenCalled();
  });

  it('returns redacted event rows without raw payload or provider identifiers', async () => {
    const { service, paymentProviderEvent } = fixture(['view:payment-events']);
    const row = providerEventRow({ paymentId: generateULID() });
    paymentProviderEvent.findMany.mockResolvedValue([row]);
    const result = await service.listEvents({}, platform);
    expect(result.events).toHaveLength(1);
    expect(result.hasMore).toBe(false);
    const serialized = JSON.stringify(result);
    for (const forbidden of [
      'evt_raw_secret_provider_id',
      '4111111111111111',
      'payer@example.com',
      'rawPayload',
      'customerId',
      'tenantId',
      'idempotencyKey',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
    expect(result.events[0]).toMatchObject({
      id: row.id,
      provider: 'sandbox',
      eventType: 'payment.completed',
      processingStatus: 'processed',
      paymentReference: row.paymentId,
    });
  });

  it('enforces the drilldown tier separately from the event list', async () => {
    const { service, paymentProviderEvent } = fixture(['view:payment-events']);
    await expect(service.getEvent(generateULID(), platform)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(paymentProviderEvent.findFirst).not.toHaveBeenCalled();
  });

  it('drills down with digested provider references and a safe payment summary', async () => {
    const { service, paymentProviderEvent } = fixture(['view:payment-event-detail']);
    const paymentId = generateULID();
    const attemptId = generateULID();
    const row = providerEventRow({
      paymentId,
      paymentAttemptId: attemptId,
      paymentSessionId: generateULID(),
      processingError: 'provider timeout after 30s',
      payment: {
        id: paymentId,
        orderId: generateULID(),
        tenantId: generateULID(),
        customerId: 'cust-secret',
        currency: 'ETB',
        amountMinor: 45000n,
        status: 'succeeded',
        provider: 'sandbox',
        metadata: { note: 'internal only' },
        createdAt: new Date('2026-11-30T09:00:00.000Z'),
        updatedAt: new Date('2026-11-30T10:00:01.000Z'),
        attempts: [
          {
            id: attemptId,
            paymentId,
            provider: 'sandbox',
            idempotencyKey: 'idem-secret',
            providerIntentId: 'pi_secret_123',
            providerPaymentId: 'pp_secret_456',
            status: 'completed',
            failureReason: null,
            providerPayload: { pan: '4111111111111111' },
            createdAt: new Date('2026-11-30T09:00:00.000Z'),
            updatedAt: new Date('2026-11-30T10:00:00.000Z'),
            completedAt: new Date('2026-11-30T10:00:00.000Z'),
          },
        ],
      },
    });
    paymentProviderEvent.findFirst.mockResolvedValue(row);
    const detail = await service.getEvent(row.id, platform);
    const serialized = JSON.stringify(detail);
    for (const forbidden of [
      'evt_raw_secret_provider_id',
      'pi_secret_123',
      'pp_secret_456',
      '4111111111111111',
      'payer@example.com',
      'cust-secret',
      'idem-secret',
      'internal only',
      'tenantId',
      'customerId',
      'rawPayload',
      'providerPayload',
      'idempotencyKey',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
    expect(detail.event.providerEventDigest).toMatch(/^[a-f0-9]{16}$/);
    expect(detail.event.processingError).toBe('provider timeout after 30s');
    expect(detail.payment).toMatchObject({
      reference: paymentId,
      status: 'succeeded',
      currency: 'ETB',
      amount: '450.00',
    });
    expect(detail.payment?.attempts[0]?.providerIntentDigest).toMatch(/^[a-f0-9]{16}$/);
  });

  it('returns null payment for unmatched provider events', async () => {
    const { service, paymentProviderEvent } = fixture(['view:payment-event-detail']);
    paymentProviderEvent.findFirst.mockResolvedValue(providerEventRow());
    const detail = await service.getEvent(generateULID(), platform);
    expect(detail.payment).toBeNull();
    expect(detail.event.providerEventDigest).toMatch(/^[a-f0-9]{16}$/);
  });

  it('rejects unknown drilldown and cursor references', async () => {
    const { service, paymentProviderEvent } = fixture([
      'view:payment-events',
      'view:payment-event-detail',
    ]);
    paymentProviderEvent.findFirst.mockResolvedValue(null);
    await expect(service.getEvent(generateULID(), platform)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.listEvents({ cursor: generateULID() }, platform)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('marks pagination state when a page overflows', async () => {
    const { service, paymentProviderEvent } = fixture(['view:payment-events']);
    paymentProviderEvent.findMany.mockResolvedValue(
      Array.from({ length: 21 }, () => providerEventRow()),
    );
    const result = await service.listEvents({}, platform);
    expect(result.events).toHaveLength(20);
    expect(result.hasMore).toBe(true);
    expect(result.nextCursor).toBe(result.events.at(-1)?.id);
  });

  it('lists collections without customer, tenant, or recorder identifiers', async () => {
    const { service, orderPaymentCollection } = fixture(['view:payment-events']);
    orderPaymentCollection.findMany.mockResolvedValue([
      {
        id: generateULID(),
        orderId: generateULID(),
        tenantId: 'tenant-secret',
        customerId: 'customer-secret',
        currency: 'ETB',
        expectedAmountMinor: 24000n,
        collectedAmountMinor: 24000n,
        status: 'reversed',
        collectedAt: new Date('2026-11-30T11:00:00.000Z'),
        receiptReference: 'RCPT-1',
        recordedByAccountId: 'recorder-secret',
        actorType: 'tenant',
        reason: null,
        reversedAt: new Date('2026-11-30T12:00:00.000Z'),
        reversedByAccountId: 'reverser-secret',
        reversalReason: 'Customer paid by bank transfer instead',
        correlationId: 'correlation-secret',
        createdAt: new Date('2026-11-30T11:05:00.000Z'),
        updatedAt: new Date('2026-11-30T12:00:00.000Z'),
      },
    ]);
    const result = await service.listCollections({}, platform);
    expect(result.collections).toHaveLength(1);
    expect(result.collections[0]).toMatchObject({
      status: 'reversed',
      currency: 'ETB',
      expectedAmount: '240.00',
      collectedAmount: '240.00',
      receiptReference: 'RCPT-1',
    });
    const serialized = JSON.stringify(result);
    for (const forbidden of [
      'tenant-secret',
      'customer-secret',
      'recorder-secret',
      'reverser-secret',
      'correlation-secret',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('enforces the event-list tier for collections', async () => {
    const { service, orderPaymentCollection } = fixture(['view:payments']);
    await expect(service.listCollections({}, platform)).rejects.toBeInstanceOf(ForbiddenException);
    expect(orderPaymentCollection.findMany).not.toHaveBeenCalled();
  });
});
