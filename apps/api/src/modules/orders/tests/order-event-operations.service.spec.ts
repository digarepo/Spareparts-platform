import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ulid } from 'ulid';

import { AuthContextManager, type AuthContext } from '../../../prisma/auth-context.extension';
import { OrderEventOperationsService } from '../order-events/order-event-operations.service';

const PLATFORM_AUTH: AuthContext = {
  accountId: 'platform-account-1',
  identityId: 'platform-identity-1',
  scope: 'platform',
};

function withPlatform<T>(operation: () => Promise<T>): Promise<T> {
  return AuthContextManager.withContext(PLATFORM_AUTH, operation);
}

describe('OrderEventOperationsService', () => {
  it('requires the operations read permission for metrics', async () => {
    const service = new OrderEventOperationsService(
      { getAuthorizationContext: vi.fn().mockResolvedValue({ permissions: [] }) } as never,
      { db: {} } as never,
    );

    await expect(withPlatform(() => service.metrics(PLATFORM_AUTH))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('returns contract-parsed backlog, retry, dead-letter, and p95 inbox metrics', async () => {
    const tx = {
      $executeRaw: vi.fn(),
      $queryRaw: vi.fn().mockResolvedValue([
        {
          backlogdepth: 3n,
          oldestdueageseconds: 12.5,
          deadletters: 1n,
          retries: 4n,
          samples: 20n,
          p95seconds: 1.4,
        },
      ]),
    };
    const db = { $transaction: vi.fn((operation: (tx: unknown) => unknown) => operation(tx)) };
    const service = new OrderEventOperationsService(
      {
        getAuthorizationContext: vi
          .fn()
          .mockResolvedValue({ permissions: ['view:order-event-operations'] }),
      } as never,
      { db } as never,
    );

    const result = await withPlatform(() => service.metrics(PLATFORM_AUTH));
    expect(result).toMatchObject({
      backlogDepth: 3,
      oldestDueAgeSeconds: 12.5,
      deadLetters: 1,
      retries: 4,
      latencyWindowHours: 24,
      eventToInbox: { samples: 20, p95Seconds: 1.4 },
    });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });

  it('caps dead-letter pages at twenty rows and exposes a cursor for the next page', async () => {
    const rows = Array.from({ length: 21 }, (_, index) => ({
      id: ulid(),
      eventId: ulid(),
      tenantId: ulid(),
      orderId: ulid(),
      channel: 'merchant_inbox',
      reminderStage: index % 2 === 0 ? 'initial' : 'reminder',
      attempts: 5,
      maxAttempts: 5,
      outcome: 'dead_lettered',
      diagnosticRef: null,
      providerMessageRef: null,
      completedAt: new Date(`2026-12-24T12:${String(index).padStart(2, '0')}:00.000Z`),
    }));
    const tx = {
      $executeRaw: vi.fn(),
      orderEventDelivery: {
        findFirst: vi.fn(),
        findMany: vi.fn().mockResolvedValue(rows),
      },
    };
    const db = { $transaction: vi.fn((operation: (tx: unknown) => unknown) => operation(tx)) };
    const service = new OrderEventOperationsService(
      {
        getAuthorizationContext: vi
          .fn()
          .mockResolvedValue({ permissions: ['view:order-event-operations'] }),
      } as never,
      { db } as never,
    );

    const result = await withPlatform(() => service.listDeadLetters({}, PLATFORM_AUTH));
    expect(result.items).toHaveLength(20);
    expect(result.hasMore).toBe(true);
    expect(result.nextCursor).toBe(rows[19]?.id);
    expect(tx.orderEventDelivery.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 21 }),
    );
  });

  it('rejects an unbounded correlation reference before mutating replay state', async () => {
    const db = { $transaction: vi.fn() };
    const service = new OrderEventOperationsService(
      {
        getAuthorizationContext: vi
          .fn()
          .mockResolvedValue({ permissions: ['act:order-event-replay'] }),
      } as never,
      { db } as never,
    );

    await expect(
      withPlatform(() =>
        service.replay(ulid(), { reason: 'operator verified provider recovery' }, PLATFORM_AUTH, {
          correlationId: 'x'.repeat(101),
        } as never),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('replays only a dead delivery and writes audit in the same transaction', async () => {
    const deliveryId = ulid();
    const eventId = ulid();
    const auditCreate = vi.fn().mockResolvedValue({});
    const tx = {
      $executeRaw: vi.fn(),
      orderEventDelivery: {
        findFirst: vi.fn().mockResolvedValue({ id: deliveryId, eventId, status: 'dead' }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      platformAuditEvent: { create: auditCreate },
    };
    const db = { $transaction: vi.fn((operation: (tx: unknown) => unknown) => operation(tx)) };
    const service = new OrderEventOperationsService(
      {
        getAuthorizationContext: vi
          .fn()
          .mockResolvedValue({ permissions: ['act:order-event-replay'] }),
      } as never,
      { db } as never,
    );

    const result = await withPlatform(() =>
      service.replay(deliveryId, { reason: 'operator verified provider recovery' }, PLATFORM_AUTH, {
        correlationId: ulid(),
      } as never),
    );

    expect(result).toMatchObject({
      deliveryId,
      status: 'pending',
      correlationId: expect.any(String),
    });
    expect(tx.orderEventDelivery.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: deliveryId, status: 'dead' },
        data: expect.objectContaining({ status: 'pending', attempts: 0, completedAt: null }),
      }),
    );
    expect(auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actorAccountId: PLATFORM_AUTH.accountId,
          action: 'order_event_delivery_replay',
          outcome: 'succeeded',
          entityType: 'order_event_delivery',
          entityId: deliveryId,
          reason: 'operator verified provider recovery',
        }),
      }),
    );
  });
});
