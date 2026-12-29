import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import type { Prisma, PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { MetricsHooks } from '../../../infrastructure/observability';
import { MerchantInboxWriter } from '../order-events/merchant-inbox-writer';
import { OrderRepository } from '../repositories/order.repository';
import { OrderEventDeliveryService } from '../order-events/order-event-delivery.service';
import {
  ORDER_EVENT_TEST_ADDRESS,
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

describe('order event delivery worker integration', () => {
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

  it('fans out staged work and delivers the initial merchant inbox entry exactly once', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    const staff = await seedAuthorizedOrderStaff(admin, fixture.tenantId);

    const workerId = `test-worker-${ulid()}`;
    const result = await service.runWorkerPass({
      workerId,
      batchSize: 10,
      concurrency: 1,
      leaseMs: 30_000,
    });

    expect(result).toMatchObject({ fanout: 1, claimed: 1, delivered: 1, suppressed: 0 });
    const deliveries = await admin.orderEventDelivery.findMany({
      where: { orderId: fixture.order.id },
      orderBy: { scheduledAt: 'asc' },
    });
    expect(deliveries).toHaveLength(3);
    expect(new Set(deliveries.map((row) => row.reminderStage))).toEqual(
      new Set(['initial', 'reminder', 'escalation']),
    );
    expect(deliveries.every((row) => row.recipientAccountId === staff.accountId)).toBe(true);
    expect(deliveries[0]).toMatchObject({
      reminderStage: 'initial',
      status: 'delivered',
      outcome: 'inbox_persisted',
      attempts: 1,
    });
    expect(deliveries[1]).toMatchObject({ reminderStage: 'reminder', status: 'pending' });
    expect(deliveries[2]).toMatchObject({ reminderStage: 'escalation', status: 'pending' });

    const entries = await admin.merchantNotificationEntry.findMany({
      where: { orderId: fixture.order.id, recipientAccountId: staff.accountId },
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: 'order_action_required',
      deliveryId: deliveries[0]?.id,
      reminderStage: 'initial',
    });
    // The alert identifies the order the merchant must act on: the human
    // reference rendered on order surfaces plus the first product. Action
    // guidance is owned by the client presentation in one place, so the
    // stored copy never embeds instructions that could conflict with the
    // actual authorized actions or future workflow language.
    const expectedRef = fixture.order.id.slice(-6).toUpperCase();
    expect(entries[0]?.title).toBe(`New order ${expectedRef} needs confirmation`);
    expect(entries[0]?.body).toContain('1 x Brake pads Standard');
    expect(entries[0]?.body).not.toContain('Confirm');
    expect(entries[0]?.body).not.toContain('cancel');
    expect(`${entries[0]?.title} ${entries[0]?.body}`).not.toContain(
      ORDER_EVENT_TEST_ADDRESS.phoneNumber,
    );
    expect(`${entries[0]?.title} ${entries[0]?.body}`).not.toContain(
      ORDER_EVENT_TEST_ADDRESS.fullName,
    );

    const heartbeat = await admin.orderEventWorkerHeartbeat.findUniqueOrThrow({
      where: { workerId },
    });
    expect(heartbeat).toMatchObject({
      workerKind: 'order_event_delivery',
      completedScans: 1,
      stoppedAt: null,
      lastErrorRef: null,
    });
    await service.markWorkerStopped(workerId);
    expect(
      (await admin.orderEventWorkerHeartbeat.findUniqueOrThrow({ where: { workerId } })).stoppedAt,
    ).toBeInstanceOf(Date);
    await service.runWorkerPass({ workerId, batchSize: 10, concurrency: 1, leaseMs: 30_000 });
    expect(
      await admin.orderEventWorkerHeartbeat.findUniqueOrThrow({ where: { workerId } }),
    ).toMatchObject({ stoppedAt: null, completedScans: 2 });
  });

  async function withSystemTransaction<T>(
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return withOrderEventActorTransaction(
      appDb,
      { scope: 'system', accountId: 'order-event-test-system' },
      operation,
    );
  }

  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  // Lease expiry is a written precondition, not elapsed wall-clock time: the
  // recovery paths under test must observe an already-expired lease no matter
  // how the host schedules the next operation. Writing the timestamp into the
  // past exercises the same expired-lease comparisons deterministically.
  // Deterministic contention barrier: instead of hoping a fixed wall-clock
  // pause lets the competing claim reach its row-lock wait, observe the
  // database's own session state. The barrier proves the lock ordering the
  // test exists to exercise, on any host speed.
  const waitForLockWaiter = async () => {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const rows = await admin.$queryRaw<Array<{ count: number }>>`
        SELECT count(*)::int AS count
        FROM pg_stat_activity
        WHERE wait_event_type = 'Lock'
          AND state = 'active'
          AND pid <> pg_backend_pid()
      `;
      if (Number(rows[0]?.count ?? 0) > 0) return;
      await pause(25);
    }
    throw new Error('competing claim never reached its row-lock wait');
  };

  const expireLeaseNow = async (deliveryId: string) => {
    // Written in database time deliberately: lease writes and expiry scans
    // both use the database clock authority, so the expired precondition must
    // be established in that same domain rather than the test host's clock.
    await admin.$executeRaw`
      UPDATE order_event_deliveries
      SET claim_expires_at = NOW() - INTERVAL '60 seconds'
      WHERE id = ${deliveryId}
    `;
  };

  const dbNow = async () => {
    const rows = await admin.$queryRaw<Array<{ now: Date }>>`SELECT NOW() AS now`;
    return rows[0]!.now;
  };

  it('writes delivery completion in the database clock authority under a skewed host clock', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    expect(await service.fanoutPendingEvents(10)).toBe(1);
    const [claim] = await service.claimDueDeliveries({
      workerId: `skew-worker-${ulid()}`,
      batchSize: 10,
      leaseMs: 30_000,
    });
    if (!claim) throw new Error('expected initial delivery claim');

    // Simulate the application host clock running ten minutes ahead of the
    // database — the disagreement class that produced clock-domain defects.
    // Only Date is faked; real timers keep the pg driver functional.
    const dbNowBefore = await dbNow();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(Date.now() + 10 * 60 * 1000));
    let outcome: string | undefined;
    try {
      outcome = await service.processClaim(claim);
    } finally {
      vi.useRealTimers();
    }
    const dbNowAfter = await dbNow();
    expect(outcome).toBe('delivered');

    const row = await admin.orderEventDelivery.findFirstOrThrow({ where: { id: claim.id } });
    // completed_at must sit inside the database-time bracket spanning the
    // operation. A host-clock write would land ~10 minutes outside it.
    expect(row.completedAt).toBeInstanceOf(Date);
    expect(row.completedAt!.getTime()).toBeGreaterThanOrEqual(dbNowBefore.getTime());
    expect(row.completedAt!.getTime()).toBeLessThanOrEqual(dbNowAfter.getTime());
    // Latency-domain consistency: completed_at cannot precede the
    // NOW()-written occurred_at it is subtracted from in the metrics.
    const event = await admin.orderEvent.findUniqueOrThrow({ where: { id: claim.eventId } });
    expect(row.completedAt!.getTime()).toBeGreaterThanOrEqual(event.occurredAt.getTime());
  });

  it('suppresses pending deliveries without sending when staff authorization is revoked', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    const staff = await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    expect(await service.fanoutPendingEvents(10)).toBe(1);
    expect(
      await admin.orderEventDelivery.count({
        where: { orderId: fixture.order.id, status: 'pending' },
      }),
    ).toBe(3);

    await admin.accountRole.deleteMany({ where: { accountId: staff.accountId } });
    const result = await service.runWorkerPass({
      workerId: `test-worker-${ulid()}`,
      batchSize: 10,
      concurrency: 1,
      leaseMs: 30_000,
    });

    expect(result).toMatchObject({ fanout: 0, claimed: 1, delivered: 0, suppressed: 1 });
    const initial = await admin.orderEventDelivery.findFirstOrThrow({
      where: { orderId: fixture.order.id, reminderStage: 'initial' },
    });
    expect(initial).toMatchObject({ status: 'suppressed', outcome: 'recipient_ineligible' });
    expect(
      await admin.merchantNotificationEntry.count({
        where: { orderId: fixture.order.id, recipientAccountId: staff.accountId },
      }),
    ).toBe(0);
  });

  it('creates no merchant call to action when confirmation commits before delayed fan-out', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    await repository.transitionTenantOrder({
      orderId: fixture.order.id,
      tenantId: fixture.tenantId,
      targetStatus: 'confirmed',
      changedBy: ulid(),
      reason: 'merchant confirmed while the worker was unavailable',
      correlationId: ulid(),
    });

    expect(await service.fanoutPendingEvents(10)).toBe(2);
    expect(await admin.orderEventDelivery.count({ where: { orderId: fixture.order.id } })).toBe(0);
    expect(
      await admin.merchantNotificationEntry.count({ where: { orderId: fixture.order.id } }),
    ).toBe(0);
    expect(
      await admin.orderEvent.count({
        where: { aggregateId: fixture.order.id, fanoutCompletedAt: null },
      }),
    ).toBe(0);
  });

  it('suppresses obsolete order-action deliveries after merchant confirmation', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    expect(await service.fanoutPendingEvents(10)).toBe(1);

    await repository.transitionTenantOrder({
      orderId: fixture.order.id,
      tenantId: fixture.tenantId,
      targetStatus: 'confirmed',
      changedBy: ulid(),
      reason: 'merchant confirmed before delivery worker ran',
      correlationId: ulid(),
    });
    const result = await service.runWorkerPass({
      workerId: `test-worker-${ulid()}`,
      batchSize: 10,
      concurrency: 1,
      leaseMs: 30_000,
    });

    expect(result).toMatchObject({ fanout: 1, claimed: 0, delivered: 0, suppressed: 0 });
    const rows = await admin.orderEventDelivery.findMany({ where: { orderId: fixture.order.id } });
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.status === 'suppressed')).toBe(true);
    expect(rows.every((row) => row.outcome === 'obsolete_order_status')).toBe(true);
    expect(
      await admin.merchantNotificationEntry.count({ where: { orderId: fixture.order.id } }),
    ).toBe(0);
  });

  it('serializes claim-time status validation behind a concurrently committing confirmation', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    expect(await service.fanoutPendingEvents(10)).toBe(1);
    const [claim] = await service.claimDueDeliveries({
      workerId: `test-worker-${ulid()}`,
      batchSize: 1,
      leaseMs: 30_000,
    });
    if (!claim) throw new Error('expected a due initial delivery claim');

    let markLocked!: () => void;
    let releaseLock!: () => void;
    const lockAcquired = new Promise<void>((resolve) => {
      markLocked = resolve;
    });
    const holdLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const confirmation = admin.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: fixture.order.id },
        data: { status: 'confirmed' },
      });
      markLocked();
      await holdLock;
    });

    await lockAcquired;
    const processing = service.processClaim(claim);
    await waitForLockWaiter();
    releaseLock();
    const [outcome] = await Promise.all([processing, confirmation]);

    expect(outcome).toBe('suppressed');
    const row = await admin.orderEventDelivery.findUniqueOrThrow({ where: { id: claim.id } });
    expect(row).toMatchObject({ status: 'suppressed', outcome: 'obsolete_order_status' });
    expect(await admin.merchantNotificationEntry.count({ where: { deliveryId: claim.id } })).toBe(
      0,
    );
  });

  it('recovers an expired claim lease and still creates only one inbox entry', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    const staff = await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    expect(await service.fanoutPendingEvents(10)).toBe(1);

    const firstClaims = await service.claimDueDeliveries({
      workerId: `stale-worker-${ulid()}`,
      batchSize: 10,
      leaseMs: 30_000,
    });
    expect(firstClaims).toHaveLength(1);
    await expireLeaseNow(firstClaims[0]!.id);

    const result = await service.runWorkerPass({
      workerId: `recovery-worker-${ulid()}`,
      batchSize: 10,
      concurrency: 1,
      leaseMs: 30_000,
    });
    expect(result).toMatchObject({ claimed: 1, delivered: 1 });

    const row = await admin.orderEventDelivery.findFirstOrThrow({
      where: { orderId: fixture.order.id, reminderStage: 'initial' },
    });
    expect(row).toMatchObject({ status: 'delivered', attempts: 2, outcome: 'inbox_persisted' });
    expect(
      await admin.merchantNotificationEntry.count({
        where: { orderId: fixture.order.id, recipientAccountId: staff.accountId },
      }),
    ).toBe(1);
  });

  it('treats a pre-existing inbox row as the recovered effect and completes the delivery', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    const staff = await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    expect(await service.fanoutPendingEvents(10)).toBe(1);
    const [claim] = await service.claimDueDeliveries({
      workerId: `ambiguous-worker-${ulid()}`,
      batchSize: 10,
      leaseMs: 30_000,
    });
    expect(claim).toBeDefined();
    if (!claim) throw new Error('expected initial delivery claim');

    await withSystemTransaction(async (tx) =>
      new MerchantInboxWriter().write(tx, {
        tenantId: fixture.tenantId,
        recipientAccountId: staff.accountId,
        orderId: fixture.order.id,
        eventId: claim.eventId,
        deliveryId: claim.id,
        reminderStage: 'initial',
      }),
    );
    await expireLeaseNow(claim.id);
    const result = await service.runWorkerPass({
      workerId: `recovery-worker-${ulid()}`,
      batchSize: 10,
      concurrency: 1,
      leaseMs: 30_000,
    });

    expect(result).toMatchObject({ claimed: 1, delivered: 1 });
    expect(
      await admin.merchantNotificationEntry.count({
        where: { deliveryId: claim.id, recipientAccountId: staff.accountId },
      }),
    ).toBe(1);
    const row = await admin.orderEventDelivery.findUniqueOrThrow({ where: { id: claim.id } });
    expect(row).toMatchObject({ status: 'delivered', attempts: 2 });
  });

  it('retries transient failures with backoff and dead letters after max attempts', async () => {
    const failingWriter = {
      write: async () => {
        throw new Error('controlled inbox failure');
      },
    } as MerchantInboxWriter;
    const failingService = new OrderEventDeliveryService(
      { db: appDb } as never,
      new MetricsHooks(),
      failingWriter,
    );
    const fixture = await seedOrderWithEvent(admin, repository);
    const staff = await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    expect(await failingService.fanoutPendingEvents(10)).toBe(1);
    const initial = await admin.orderEventDelivery.findFirstOrThrow({
      where: { orderId: fixture.order.id, reminderStage: 'initial' },
    });

    const outcomes: string[] = [];
    for (let cycle = 0; cycle < 5; cycle += 1) {
      const result = await failingService.runWorkerPass({
        workerId: `failing-worker-${ulid()}`,
        batchSize: 10,
        concurrency: 1,
        leaseMs: 30_000,
      });
      outcomes.push(result.dead === 1 ? 'dead' : result.retried === 1 ? 'retried' : 'unexpected');
      if (cycle < 4) {
        await withSystemTransaction(async (tx) => {
          await tx.$executeRaw`
            UPDATE order_event_deliveries
            SET next_attempt_at = NOW() - INTERVAL '1 second'
            WHERE id = ${initial.id}
          `;
        });
      }
    }

    expect(outcomes).toEqual(['retried', 'retried', 'retried', 'retried', 'dead']);
    const row = await admin.orderEventDelivery.findUniqueOrThrow({ where: { id: initial.id } });
    expect(row).toMatchObject({ status: 'dead', outcome: 'dead_lettered', attempts: 5 });
    expect(row.diagnosticRef).toMatch(/^[a-f0-9]{24}$/);
    expect(row.diagnosticRef).not.toContain('controlled inbox failure');
    expect(
      await admin.merchantNotificationEntry.count({
        where: { orderId: fixture.order.id, recipientAccountId: staff.accountId },
      }),
    ).toBe(0);
  });

  it('dead-letters an expired final claim instead of retrying it forever', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    expect(await service.fanoutPendingEvents(10)).toBe(1);
    const initial = await admin.orderEventDelivery.findFirstOrThrow({
      where: { orderId: fixture.order.id, reminderStage: 'initial' },
    });

    for (let cycle = 0; cycle < 5; cycle += 1) {
      const claims = await service.claimDueDeliveries({
        workerId: `crashing-worker-${cycle}-${ulid()}`,
        batchSize: 10,
        leaseMs: 30_000,
      });
      expect(claims.map((claim) => claim.id)).toEqual([initial.id]);
      expect(claims[0]?.attempts).toBe(cycle + 1);
      await expireLeaseNow(initial.id);
    }

    const recoveryClaims = await service.claimDueDeliveries({
      workerId: `recovery-worker-${ulid()}`,
      batchSize: 10,
      leaseMs: 30_000,
    });
    expect(recoveryClaims).toHaveLength(0);
    const row = await admin.orderEventDelivery.findUniqueOrThrow({ where: { id: initial.id } });
    expect(row).toMatchObject({
      status: 'dead',
      outcome: 'dead_lettered',
      attempts: 5,
    });
    expect(row.completedAt).toBeInstanceOf(Date);
  });

  it('uses SKIP LOCKED claims so concurrent workers cannot claim the same delivery', async () => {
    const fixtures = await Promise.all([
      seedOrderWithEvent(admin, repository),
      seedOrderWithEvent(admin, repository),
      seedOrderWithEvent(admin, repository),
    ]);
    for (const fixture of fixtures) await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    expect(await service.fanoutPendingEvents(10)).toBe(3);

    const [first, second] = await Promise.all([
      service.claimDueDeliveries({
        workerId: `concurrent-worker-a-${ulid()}`,
        batchSize: 10,
        leaseMs: 30_000,
      }),
      service.claimDueDeliveries({
        workerId: `concurrent-worker-b-${ulid()}`,
        batchSize: 10,
        leaseMs: 30_000,
      }),
    ]);

    const ids = [...first, ...second].map((claim) => claim.id);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(ids)).toEqual(
      new Set(
        (
          await admin.orderEventDelivery.findMany({
            where: { reminderStage: 'initial' },
            select: { id: true },
          })
        ).map((row) => row.id),
      ),
    );
  });

  it('fences a stale claim token so a late worker cannot overwrite recovery work', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    const staff = await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    expect(await service.fanoutPendingEvents(10)).toBe(1);

    const [staleClaim] = await service.claimDueDeliveries({
      workerId: `stale-worker-${ulid()}`,
      batchSize: 10,
      leaseMs: 30_000,
    });
    expect(staleClaim).toBeDefined();
    if (!staleClaim) throw new Error('expected stale claim');
    await expireLeaseNow(staleClaim.id);
    const [recoveryClaim] = await service.claimDueDeliveries({
      workerId: `recovery-worker-${ulid()}`,
      batchSize: 10,
      leaseMs: 30_000,
    });
    expect(recoveryClaim).toBeDefined();
    if (!recoveryClaim) throw new Error('expected recovery claim');

    await expect(service.processClaim(staleClaim)).resolves.toBe('fenced');
    expect(
      await admin.merchantNotificationEntry.count({
        where: { deliveryId: staleClaim.id, recipientAccountId: staff.accountId },
      }),
    ).toBe(0);

    await expect(service.processClaim(recoveryClaim)).resolves.toBe('delivered');
    const row = await admin.orderEventDelivery.findUniqueOrThrow({ where: { id: staleClaim.id } });
    expect(row).toMatchObject({ status: 'delivered', outcome: 'inbox_persisted', attempts: 2 });
    expect(
      await admin.merchantNotificationEntry.count({
        where: { deliveryId: staleClaim.id, recipientAccountId: staff.accountId },
      }),
    ).toBe(1);
  });

  it('isolates a poisoned event so healthy backlog events still fan out', async () => {
    // Replicate the only orphan shape that can exist: an event written
    // validly whose order row later disappears (impossible in production
    // append-only operation, but exactly what cross-suite truncation produces
    // in the shared test database). The worker must never let one poisoned
    // row starve the healthy backlog.
    const poisonSeed = await seedOrderWithEvent(admin, repository);
    const poisonTenantId = poisonSeed.tenantId;
    await admin.$executeRaw`DELETE FROM order_items WHERE order_id = ${poisonSeed.order.id}`;
    await admin.$executeRaw`DELETE FROM order_status_history WHERE order_id = ${poisonSeed.order.id}`;
    await admin.$executeRaw`DELETE FROM orders WHERE id = ${poisonSeed.order.id}`;
    // Requeue the event so the scan encounters it as unresolved work.
    await admin.orderEvent.updateMany({
      where: { tenantId: poisonTenantId },
      data: { fanoutCompletedAt: null },
    });

    const fixture = await seedOrderWithEvent(admin, repository);
    await seedAuthorizedOrderStaff(admin, fixture.tenantId);

    const fanned = await service.fanoutPendingEvents(10);
    expect(fanned).toBeGreaterThanOrEqual(1);

    // The healthy event fanned out; the poisoned one did not complete.
    const healthyEvent = await admin.orderEvent.findFirstOrThrow({
      where: { tenantId: fixture.tenantId },
    });
    expect(healthyEvent.fanoutCompletedAt).not.toBeNull();
    const poisonEvent = await admin.orderEvent.findFirstOrThrow({
      where: { tenantId: poisonTenantId },
    });
    expect(poisonEvent.fanoutCompletedAt).toBeNull();
  });

  it('uses the durable due-time scan to deliver a missed reminder after restart', async () => {
    const fixture = await seedOrderWithEvent(admin, repository);
    const staff = await seedAuthorizedOrderStaff(admin, fixture.tenantId);
    const firstWorker = `first-worker-${ulid()}`;
    const first = await service.runWorkerPass({
      workerId: firstWorker,
      batchSize: 10,
      concurrency: 1,
      leaseMs: 30_000,
    });
    expect(first).toMatchObject({ claimed: 1, delivered: 1 });

    const reminder = await admin.orderEventDelivery.findFirstOrThrow({
      where: { orderId: fixture.order.id, reminderStage: 'reminder' },
    });
    expect(reminder.status).toBe('pending');
    await withSystemTransaction(async (tx) => {
      await tx.$executeRaw`
        UPDATE order_event_deliveries
        SET next_attempt_at = NOW() - INTERVAL '1 second'
        WHERE id = ${reminder.id}
      `;
    });

    // No wakeup, timer state, or broker record exists outside PostgreSQL. A
    // later worker pass scans the persisted due time and recovers the row.
    const second = await service.runWorkerPass({
      workerId: `restart-worker-${ulid()}`,
      batchSize: 10,
      concurrency: 1,
      leaseMs: 30_000,
    });
    expect(second).toMatchObject({ fanout: 0, claimed: 1, delivered: 1 });
    const recovered = await admin.orderEventDelivery.findUniqueOrThrow({
      where: { id: reminder.id },
    });
    expect(recovered).toMatchObject({ status: 'delivered', outcome: 'inbox_persisted' });
    expect(
      await admin.merchantNotificationEntry.count({
        where: { orderId: fixture.order.id, recipientAccountId: staff.accountId },
      }),
    ).toBe(2);
  });
});
