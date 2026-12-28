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

  it('measures commit-to-inbox wall time with percentile evidence', async () => {
    const samples: number[] = [];
    const iterations = 30;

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

      let inboxVisibleAt: number | null = null;
      let committedAt = 0;
      try {
        const seeded = await seedOrderWithEvent(admin, repository);
        // The order commit completed inside the repository call microseconds
        // before resolution; this is the honest commit-time reference point.
        committedAt = performance.now();
        await seedAuthorizedOrderStaff(admin, seeded.tenantId);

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
      } finally {
        // The scheduler must never outlive its iteration: a leaked worker
        // keeps ticking against fixtures the next iteration truncates.
        await scheduler.onModuleDestroy();
      }

      expect(inboxVisibleAt).not.toBeNull();
      samples.push((inboxVisibleAt as number) - committedAt);
    }

    samples.sort((a, b) => a - b);
    const percentile = (p: number) => {
      const rank = (p / 100) * (samples.length - 1);
      const lower = Math.floor(rank);
      const upper = Math.ceil(rank);
      if (lower === upper) return samples[lower]!;
      return samples[lower]! + (samples[upper]! - samples[lower]!) * (rank - lower);
    };
    const median = percentile(50);
    const p95 = percentile(95);
    const p99 = percentile(99);
    // Stage-honest evidence output: this measurement is commit-to-inbox
    // persistence only. Provider acceptance is measured separately because
    // push uses a controlled transport in tests, and actual device delivery
    // cannot be measured without real devices and is explicitly not claimed.
    console.log(
      `order-event commit-to-inbox latency ms over ${iterations} samples: median ${median.toFixed(0)} | p95 ${p95.toFixed(0)} | p99 ${p99.toFixed(0)} | max ${samples[samples.length - 1]!.toFixed(0)}`,
    );
    expect(median).toBeLessThan(5_000);
    expect(p95).toBeLessThan(5_000);
  }, 180_000);
});
