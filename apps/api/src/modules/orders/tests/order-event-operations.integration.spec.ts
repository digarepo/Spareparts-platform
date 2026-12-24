import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';

import { MetricsHooks } from '../../../infrastructure/observability';
import { OrderEventDeliveryService } from '../order-events/order-event-delivery.service';
import { OrderEventOperationsService } from '../order-events/order-event-operations.service';
import type { OrderRepository } from '../repositories/order.repository';
import {
  createPrivilegedOrderRepository,
  seedAuthorizedOrderStaff,
  seedOrderWithEvent,
  truncateOrderEventFixtureTables,
  withOrderEventActorContext,
  withOrderEventActorTransaction,
} from './order-event-test-support';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://test_spareparts:test_spareparts@localhost:5434/test_spareparts';
const TEST_DB_PATH = new URL(TEST_DATABASE_URL).pathname;
const ADMIN_DATABASE_URL =
  process.env.SEED_DATABASE_URL ||
  (process.env.DATABASE_URL
    ? process.env.DATABASE_URL.replace(/\/[^/?]+(\?.*)?$/, TEST_DB_PATH)
    : undefined);

describe('order event operations integration', () => {
  let admin: PrismaClient;
  let appDb: PrismaClient;
  let repository: OrderRepository;
  let worker: OrderEventDeliveryService;
  let operations: OrderEventOperationsService;
  const platformAccountId = `platform-${ulid().toLowerCase()}`;
  const platformAuth = {
    accountId: platformAccountId,
    identityId: platformAccountId,
    scope: 'platform',
  };

  beforeAll(async () => {
    if (!ADMIN_DATABASE_URL) throw new Error('SEED_DATABASE_URL is required');
    admin = createPrismaClient(ADMIN_DATABASE_URL);
    appDb = createPrismaClient(TEST_DATABASE_URL);
    await admin.$connect();
    await appDb.$connect();
    repository = createPrivilegedOrderRepository(admin);
    worker = new OrderEventDeliveryService({ db: appDb } as never, new MetricsHooks());
    operations = new OrderEventOperationsService(
      {
        getAuthorizationContext: vi.fn().mockResolvedValue({
          permissions: ['view:order-event-operations', 'act:order-event-replay'],
        }),
      } as never,
      { db: appDb } as never,
    );
  });

  beforeEach(async () => {
    await truncateOrderEventFixtureTables(admin);
  });

  afterAll(async () => {
    await admin.$disconnect();
    await appDb.$disconnect();
  });

  function withPlatform<T>(operation: () => Promise<T>): Promise<T> {
    return withOrderEventActorContext(
      { scope: 'platform', accountId: platformAccountId },
      operation,
    );
  }

  async function markStageDead(
    orderId: string,
    reminderStage: 'initial' | 'reminder' | 'escalation',
  ) {
    const row = await admin.orderEventDelivery.findFirstOrThrow({
      where: { orderId, reminderStage },
    });
    const updated = await withOrderEventActorTransaction(
      appDb,
      { scope: 'system', accountId: 'order-event-test-system' },
      async (tx) =>
        tx.orderEventDelivery.updateMany({
          where: { id: row.id },
          data: {
            status: 'dead',
            attempts: 5,
            completedAt: new Date(),
            outcome: 'dead_lettered',
            diagnosticRef: null,
          },
        }),
    );
    expect(updated.count).toBe(1);
    return row;
  }

  it('reports database-derived backlog, retries, dead letters, and event-to-inbox p95', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    await worker.runWorkerPass({ workerId: `ops-worker-${ulid()}`, batchSize: 10, concurrency: 1 });

    const initialMetrics = await withPlatform(() => operations.metrics(platformAuth));
    expect(initialMetrics.backlogDepth).toBe(0);
    expect(initialMetrics.deadLetters).toBe(0);
    expect(initialMetrics.retries).toBe(0);
    expect(initialMetrics.latencyWindowHours).toBe(24);
    expect(initialMetrics.eventToInbox.samples).toBe(1);
    expect(initialMetrics.eventToInbox.p95Seconds).toEqual(expect.any(Number));
    expect(initialMetrics.eventToInbox.p95Seconds).toBeGreaterThanOrEqual(0);

    const initialDelivery = await admin.orderEventDelivery.findFirstOrThrow({
      where: { orderId: fixture.order.id, reminderStage: 'initial' },
    });
    await withOrderEventActorTransaction(
      appDb,
      { scope: 'system', accountId: 'order-event-test-system' },
      async (tx) =>
        tx.orderEventDelivery.updateMany({
          where: { id: initialDelivery.id },
          data: { completedAt: new Date(Date.now() - 25 * 60 * 60_000) },
        }),
    );
    const outsideWindowMetrics = await withPlatform(() => operations.metrics(platformAuth));
    expect(outsideWindowMetrics.eventToInbox).toEqual({ samples: 0, p95Seconds: null });
    await withOrderEventActorTransaction(
      appDb,
      { scope: 'system', accountId: 'order-event-test-system' },
      async (tx) =>
        tx.orderEventDelivery.updateMany({
          where: { id: initialDelivery.id },
          data: { completedAt: new Date() },
        }),
    );

    const reminder = await admin.orderEventDelivery.findFirstOrThrow({
      where: { orderId: fixture.order.id, reminderStage: 'reminder' },
    });
    await withOrderEventActorTransaction(
      appDb,
      { scope: 'system', accountId: 'order-event-test-system' },
      async (tx) =>
        tx.orderEventDelivery.updateMany({
          where: { id: reminder.id },
          data: { nextAttemptAt: new Date(Date.now() - 1_000) },
        }),
    );
    await worker.runWorkerPass({ workerId: `ops-worker-${ulid()}`, batchSize: 10, concurrency: 1 });
    const afterReminderMetrics = await withPlatform(() => operations.metrics(platformAuth));
    expect(afterReminderMetrics.eventToInbox.samples).toBe(1);

    await markStageDead(fixture.order.id, 'escalation');
    const deadMetrics = await withPlatform(() => operations.metrics(platformAuth));
    expect(deadMetrics).toMatchObject({ backlogDepth: 0, deadLetters: 1, retries: 0 });
  });

  it('lists dead letters without recipients and replays them with an atomic audit record', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    await worker.runWorkerPass({ workerId: `ops-worker-${ulid()}`, batchSize: 10, concurrency: 1 });
    const dead = await markStageDead(fixture.order.id, 'reminder');

    const listed = await withPlatform(() => operations.listDeadLetters({}, platformAuth));
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({
      id: dead.id,
      orderId: fixture.order.id,
      tenantId: fixture.tenantId,
      outcome: 'dead_lettered',
      attempts: 5,
    });
    expect(listed.items[0]).not.toHaveProperty('recipientAccountId');
    expect(listed.items[0]).not.toHaveProperty('errorMessage');

    const correlationId = ulid();
    const replayed = await withPlatform(() =>
      operations.replay(
        dead.id,
        { reason: 'operator verified recovery in isolated test' },
        platformAuth,
        { correlationId },
      ),
    );
    expect(replayed).toMatchObject({ deliveryId: dead.id, status: 'pending', correlationId });

    const row = await admin.orderEventDelivery.findUniqueOrThrow({ where: { id: dead.id } });
    expect(row).toMatchObject({ status: 'pending', attempts: 0, completedAt: null, outcome: null });
    const audit = await admin.platformAuditEvent.findUniqueOrThrow({
      where: { id: replayed.auditEventId },
    });
    expect(audit).toMatchObject({
      actorAccountId: platformAccountId,
      action: 'order_event_delivery_replay',
      outcome: 'succeeded',
      entityType: 'order_event_delivery',
      entityId: dead.id,
      correlationId,
    });

    const empty = await withPlatform(() => operations.listDeadLetters({}, platformAuth));
    expect(empty.items).toHaveLength(0);
  });
});
