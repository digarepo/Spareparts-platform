import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';

import { MetricsHooks } from '../../../infrastructure/observability';
import { OrderEventDeliveryService } from '../order-events/order-event-delivery.service';
import type { OrderRepository } from '../repositories/order.repository';
import {
  createPrivilegedOrderRepository,
  seedAuthorizedOrderStaff,
  seedOrderWithEvent,
  truncateOrderEventFixtureTables,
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

describe('order event RLS and database guard integration', () => {
  let admin: PrismaClient;
  let appDb: PrismaClient;
  let repository: OrderRepository;
  let service: OrderEventDeliveryService;

  beforeAll(async () => {
    if (!ADMIN_DATABASE_URL) throw new Error('SEED_DATABASE_URL is required');
    admin = createPrismaClient(ADMIN_DATABASE_URL);
    appDb = createPrismaClient(TEST_DATABASE_URL);
    await admin.$connect();
    await appDb.$connect();
    repository = createPrivilegedOrderRepository(admin);
    service = new OrderEventDeliveryService({ db: appDb } as never, new MetricsHooks());
  });

  beforeEach(async () => {
    await truncateOrderEventFixtureTables(admin);
  });

  afterAll(async () => {
    await admin.$disconnect();
    await appDb.$disconnect();
  });

  it('lets only the recipient read an inbox entry and mutate only its read state', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    const staff = await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    await service.runWorkerPass({
      workerId: `rls-worker-${ulid()}`,
      batchSize: 10,
      concurrency: 1,
    });
    const otherStaff = await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    const entry = await admin.merchantNotificationEntry.findFirstOrThrow({
      where: { orderId: fixture.order.id, recipientAccountId: staff.accountId },
    });

    const recipientRows = await withOrderEventActorTransaction(
      appDb,
      { scope: 'tenant', accountId: staff.accountId, tenantId: fixture.tenantId },
      async (tx) => tx.merchantNotificationEntry.count({ where: { orderId: fixture.order.id } }),
    );
    const otherRows = await withOrderEventActorTransaction(
      appDb,
      { scope: 'tenant', accountId: otherStaff.accountId, tenantId: fixture.tenantId },
      async (tx) => tx.merchantNotificationEntry.count({ where: { orderId: fixture.order.id } }),
    );
    expect(recipientRows).toBe(1);
    expect(otherRows).toBe(0);

    const readUpdate = await withOrderEventActorTransaction(
      appDb,
      { scope: 'tenant', accountId: staff.accountId, tenantId: fixture.tenantId },
      async (tx) =>
        tx.merchantNotificationEntry.updateMany({
          where: { id: entry.id },
          data: { readAt: new Date() },
        }),
    );
    expect(readUpdate.count).toBe(1);

    await expect(
      withOrderEventActorTransaction(
        appDb,
        { scope: 'tenant', accountId: staff.accountId, tenantId: fixture.tenantId },
        async (tx) =>
          tx.merchantNotificationEntry.updateMany({
            where: { id: entry.id },
            data: { title: 'forged notification' },
          }),
      ),
    ).rejects.toThrow(/merchant notification content is immutable/i);
  });

  it('hides queue state from tenant actors and recipient helpers from non-system actors', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    const staff = await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    expect(await service.fanoutPendingEvents(10)).toBe(1);
    // A second tenant's event exists in the same database. The unfiltered
    // count below must still see only the actor's own tenant boundary.
    await seedOrderWithEvent(admin, repository);

    const tenantVisibility = await withOrderEventActorTransaction(
      appDb,
      { scope: 'tenant', accountId: staff.accountId, tenantId: fixture.tenantId },
      async (tx) => ({
        events: await tx.orderEvent.count(),
        deliveries: await tx.orderEventDelivery.count(),
      }),
    );
    expect(tenantVisibility).toEqual({ events: 1, deliveries: 0 });

    const platformDeliveries = await withOrderEventActorTransaction(
      appDb,
      { scope: 'platform', accountId: ulid() },
      async (tx) => tx.orderEventDelivery.count({ where: { tenantId: fixture.tenantId } }),
    );
    expect(platformDeliveries).toBe(3);

    await expect(
      withOrderEventActorTransaction(
        appDb,
        { scope: 'tenant', accountId: staff.accountId, tenantId: fixture.tenantId },
        async (tx) =>
          tx.$queryRaw`SELECT account_id FROM app.order_action_recipients(${fixture.tenantId})`,
      ),
    ).rejects.toThrow(/only callable within the internal system boundary/i);
  });

  it('rejects forged version events and duplicate event facts', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    const staff = await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    const history = await admin.orderStatusHistory.findFirstOrThrow({
      where: { orderId: fixture.order.id },
    });

    await expect(
      withOrderEventActorTransaction(
        appDb,
        { scope: 'tenant', accountId: staff.accountId, tenantId: fixture.tenantId },
        async (tx) =>
          tx.orderEvent.create({
            data: {
              id: ulid(),
              tenantId: fixture.tenantId,
              aggregateType: 'order',
              aggregateId: fixture.order.id,
              aggregateVersion: 99,
              transitionId: history.id,
              eventType: 'order_created',
              schemaVersion: 1,
              payload: { previousStatus: null, newStatus: 'pending' },
              occurredAt: new Date(),
            },
          }),
      ),
    ).rejects.toThrow(/version does not match the order aggregate version/i);

    await expect(
      withOrderEventActorTransaction(
        appDb,
        { scope: 'tenant', accountId: staff.accountId, tenantId: fixture.tenantId },
        async (tx) =>
          tx.orderEvent.create({
            data: {
              id: ulid(),
              tenantId: fixture.tenantId,
              aggregateType: 'order',
              aggregateId: fixture.order.id,
              aggregateVersion: 1,
              transitionId: history.id,
              eventType: 'order_created',
              schemaVersion: 1,
              payload: { previousStatus: null, newStatus: 'pending' },
              occurredAt: new Date(),
            },
          }),
      ),
    ).rejects.toThrow();
  });

  it('keeps exact duplicate fanout repeatable after recipient revocation', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    const staff = await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    expect(await service.fanoutPendingEvents(10)).toBe(1);
    const delivery = await admin.orderEventDelivery.findFirstOrThrow({
      where: { orderId: fixture.order.id, reminderStage: 'initial' },
    });

    await admin.accountRole.deleteMany({ where: { accountId: staff.accountId } });
    const duplicateCount = await withOrderEventActorTransaction(
      appDb,
      { scope: 'system', accountId: 'order-event-test-system' },
      async (tx) =>
        tx.$executeRaw`
          INSERT INTO order_event_deliveries (
            id, event_id, tenant_id, order_id, recipient_account_id, channel,
            reminder_stage, status, scheduled_at, next_attempt_at, attempts,
            max_attempts, created_at, updated_at
          ) VALUES (
            ${ulid()}, ${delivery.eventId}, ${delivery.tenantId}, ${delivery.orderId},
            ${delivery.recipientAccountId}, ${delivery.channel}, ${delivery.reminderStage},
            'pending', ${delivery.scheduledAt}, ${delivery.nextAttemptAt}, 0,
            ${delivery.maxAttempts}, NOW(), NOW()
          )
          ON CONFLICT ("event_id", "recipient_account_id", "channel", "reminder_stage") DO NOTHING
        `,
    );
    expect(duplicateCount).toBe(0);

    const result = await service.runWorkerPass({
      workerId: `test-worker-${ulid()}`,
      batchSize: 10,
      concurrency: 1,
      leaseMs: 30_000,
    });
    expect(result).toMatchObject({ claimed: 1, delivered: 0, suppressed: 1 });
    expect(
      (await admin.orderEventDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).outcome,
    ).toBe('recipient_ineligible');
  });

  it('protects delivery identity and confines platform replay to fresh dead-letter state', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    const staff = await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    expect(await service.fanoutPendingEvents(10)).toBe(1);
    const delivery = await admin.orderEventDelivery.findFirstOrThrow({
      where: { orderId: fixture.order.id, reminderStage: 'initial' },
    });

    await expect(
      withOrderEventActorTransaction(
        appDb,
        { scope: 'system', accountId: 'order-event-test-system' },
        async (tx) =>
          tx.orderEventDelivery.updateMany({
            where: { id: delivery.id },
            data: { orderId: ulid() },
          }),
      ),
    ).rejects.toThrow(/identity fields are immutable/i);

    await expect(
      withOrderEventActorTransaction(appDb, { scope: 'platform', accountId: ulid() }, async (tx) =>
        tx.orderEventDelivery.updateMany({
          where: { id: delivery.id },
          data: { status: 'pending' },
        }),
      ),
    ).rejects.toThrow(/only replay dead-letter deliveries/i);

    const deadUpdate = await withOrderEventActorTransaction(
      appDb,
      { scope: 'system', accountId: 'order-event-test-system' },
      async (tx) =>
        tx.orderEventDelivery.updateMany({
          where: { id: delivery.id },
          data: {
            status: 'dead',
            attempts: 5,
            completedAt: new Date(),
            outcome: 'dead_lettered',
          },
        }),
    );
    expect(deadUpdate.count).toBe(1);

    await expect(
      withOrderEventActorTransaction(appDb, { scope: 'platform', accountId: ulid() }, async (tx) =>
        tx.orderEventDelivery.updateMany({
          where: { id: delivery.id },
          data: {
            status: 'pending',
            attempts: 0,
            nextAttemptAt: new Date(Date.now() + 3_600_000),
            completedAt: null,
            outcome: null,
            claimedBy: null,
            claimToken: null,
            claimedAt: null,
            claimExpiresAt: null,
            lastAttemptAt: null,
          },
        }),
      ),
    ).rejects.toThrow(/only replay dead-letter deliveries/i);

    const replay = await withOrderEventActorTransaction(
      appDb,
      { scope: 'platform', accountId: ulid() },
      async (tx) =>
        tx.orderEventDelivery.updateMany({
          where: { id: delivery.id },
          data: {
            status: 'pending',
            attempts: 0,
            completedAt: null,
            outcome: null,
            diagnosticRef: null,
            claimedBy: null,
            claimToken: null,
            claimedAt: null,
            claimExpiresAt: null,
            lastAttemptAt: null,
          },
        }),
    );
    expect(replay.count).toBe(1);

    const replayed = await admin.orderEventDelivery.findUniqueOrThrow({
      where: { id: delivery.id },
    });
    expect(replayed).toMatchObject({
      status: 'pending',
      attempts: 0,
      recipientAccountId: staff.accountId,
    });
  });
});
