import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';

import { MetricsHooks } from '../../../infrastructure/observability';
import { OrderEventDeliveryService } from '../order-events/order-event-delivery.service';
import { OrderEventDeliveryScheduler } from '../order-events/order-event-delivery.scheduler';
import {
  createPrivilegedOrderRepository,
  seedAuthorizedOrderStaff,
  seedOrderWithEvent,
  truncateOrderEventFixtureTables,
} from './order-event-test-support';

const ADMIN_DATABASE_URL = process.env.SEED_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
const RESTRICTED_DATABASE_URL = process.env.TEST_DATABASE_URL;

/**
 * End-to-end latency evidence: the wall-clock time from order transaction
 * commit to merchant inbox availability through the real scheduler tick
 * loop, including polling interval. Production cadence is one second, so a
 * commit landing anywhere in the tick cycle should surface well inside the
 * five-second pilot goal with generous margin.
 */
describe('order event end-to-end latency through the scheduler', () => {
  let admin: PrismaClient;
  let restricted: PrismaClient;
  const savedEnv: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const name of [
      'ORDER_EVENT_DELIVERY_WORKER_INTERVAL_MS',
      'ORDER_EVENT_DELIVERY_WORKER_INITIAL_DELAY_MS',
      'ORDER_EVENT_DELIVERY_WORKER_ENABLED',
    ]) {
      savedEnv[name] = process.env[name];
    }
    admin = createPrismaClient(ADMIN_DATABASE_URL as string);
    restricted = createPrismaClient(RESTRICTED_DATABASE_URL as string);
    await admin.$connect();
    await restricted.$connect();
  });

  afterAll(async () => {
    // Restore the process environment exactly: vitest workers share process
    // state across files, and leaking enablement would activate schedulers
    // in unrelated test application boots.
    for (const [name, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    process.env.ORDER_EVENT_DELIVERY_WORKER_ENABLED = 'false';
    await admin?.$disconnect();
    await restricted?.$disconnect();
  });

  it('measures commit-to-inbox wall time across repeated samples', async () => {
    const samples: number[] = [];
    const iterations = 5;

    for (let index = 0; index < iterations; index += 1) {
      await truncateOrderEventFixtureTables(admin);
      const repository = createPrivilegedOrderRepository(admin);

      const service = new OrderEventDeliveryService(
        { db: restricted } as never,
        new MetricsHooks(),
      );
      const scheduler = new OrderEventDeliveryScheduler(service);

      // Production cadence: one-second ticks. The scheduler is already in
      // steady state when the order commits, as in production operation.
      process.env.ORDER_EVENT_DELIVERY_WORKER_INTERVAL_MS = '1000';
      process.env.ORDER_EVENT_DELIVERY_WORKER_INITIAL_DELAY_MS = '0';
      process.env.ORDER_EVENT_DELIVERY_WORKER_ENABLED = 'true';
      scheduler.onModuleInit();

      const seeded = await seedOrderWithEvent(admin, repository);
      // The order commit completed inside the repository call microseconds
      // before resolution; this is the honest commit-time reference point.
      const committedAt = performance.now();
      await seedAuthorizedOrderStaff(admin, seeded.tenantId);

      let inboxVisibleAt: number | null = null;
      const deadline = committedAt + 15_000;
      while (performance.now() < deadline) {
        const entry = await admin.merchantNotificationEntry.findFirst({
          where: { tenantId: seeded.tenantId, orderId: seeded.order.id },
        });
        if (entry) {
          inboxVisibleAt = performance.now();
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      await scheduler.onModuleDestroy();

      expect(inboxVisibleAt).not.toBeNull();
      samples.push((inboxVisibleAt as number) - committedAt);
    }

    samples.sort((a, b) => a - b);
    const median = samples[Math.floor(samples.length / 2)]!;
    const p95ish = samples[samples.length - 1]!;
    // Evidence output for the release report: production cadence includes up
    // to one full tick of polling delay by design.
    console.log(
      `order-event end-to-end latency samples (ms): ${samples.map((s) => s.toFixed(0)).join(', ')} | median ${median.toFixed(0)} | max ${p95ish.toFixed(0)}`,
    );
    // Hard guardrail: every sample must stay well inside the 5s pilot goal.
    expect(p95ish).toBeLessThan(5_000);
  }, 120_000);
});
