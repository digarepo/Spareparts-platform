/**
 * Shadow confirmation evaluation integration coverage.
 *
 * Exercises the real database path: seeded constraint-valid orders and
 * events, the system-actor evaluator, decision-row evidence, idempotency and
 * concurrency, failure isolation, and the RLS boundary that keeps policy
 * evidence internal.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';

import { createPrismaClient } from '@spareparts/db/client';

import { ConfirmationShadowEvaluatorService } from '../confirmation-policy/confirmation-shadow-evaluator.service';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  createPrivilegedOrderRepository,
  seedOrderWithEvent,
  truncateOrderEventFixtureTables,
  withOrderEventActorTransaction,
} from './order-event-test-support';

const ADMIN_DATABASE_URL = process.env.SEED_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
const RESTRICTED_DATABASE_URL = process.env.TEST_DATABASE_URL;

function asPrismaService(client: PrismaClient): PrismaService {
  return { db: client } as unknown as PrismaService;
}

async function decisionRow(admin: PrismaClient, orderId: string) {
  const rows = await admin.$queryRawUnsafe<
    Array<{
      decision: string;
      reason_codes: unknown;
      fact_snapshot: unknown;
      policy_version: string;
      mode: string;
    }>
  >(
    `SELECT decision, reason_codes, fact_snapshot, policy_version, mode
       FROM order_confirmation_decisions WHERE order_id = $1`,
    orderId,
  );
  return rows[0] ?? null;
}

describe('confirmation shadow evaluation integration', () => {
  let admin: PrismaClient;
  let restricted: PrismaClient;
  let evaluator: ConfirmationShadowEvaluatorService;

  beforeAll(async () => {
    admin = createPrismaClient(ADMIN_DATABASE_URL as string);
    await admin.$connect();
    restricted = createPrismaClient(RESTRICTED_DATABASE_URL as string);
    await restricted.$connect();
    evaluator = new ConfirmationShadowEvaluatorService(asPrismaService(admin));
  });

  afterAll(async () => {
    await admin?.$disconnect();
    await restricted?.$disconnect();
  });

  beforeEach(async () => {
    await truncateOrderEventFixtureTables(admin);
  });

  it('records an ineligible shadow decision with composed reasons for a default tenant order', async () => {
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);

    const count = await evaluator.evaluatePendingOrders();
    expect(count).toBe(1);

    const row = await decisionRow(admin, seeded.order.id);
    expect(row).toBeTruthy();
    expect(row!.mode).toBe('shadow');
    expect(row!.decision).toBe('ineligible');
    const reasons = row!.reason_codes as string[];
    // The tenant never opted in and checkout does not snapshot terms yet;
    // stock and reservation facts are healthy for this fixture, so they
    // contribute no reasons.
    expect(reasons).toContain('merchant_not_opted_in');
    expect(reasons).toContain('terms_not_snapshotted');
    expect(reasons).not.toContain('stock_not_reliably_tracked');
    expect(reasons).not.toContain('reservation_not_active');
    expect(row!.policy_version).toBe('1');
    const snapshot = row!.fact_snapshot as Record<string, unknown>;
    expect(snapshot['linesAllTracked']).toBe(true);
    expect(snapshot['linesAllReserved']).toBe(true);
    expect(snapshot['factsComplete']).toBe(true);
  });

  it('never mutates order, payment, inventory, or fulfillment state while deciding', async () => {
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);

    // Snapshot every stateful surface the evaluator must never touch. The
    // shadow decision row itself is the only write the evaluation may
    // produce; everything operational must be bit-identical afterward.
    async function operationalState() {
      const [order] = await admin.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM orders WHERE id = $1`,
        seeded.order.id,
      );
      const items = await admin.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM order_items WHERE order_id = $1 ORDER BY id`,
        seeded.order.id,
      );
      const history = await admin.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM order_status_history WHERE order_id = $1 ORDER BY id`,
        seeded.order.id,
      );
      const inventory = await admin.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM inventory_items WHERE tenant_id = $1 ORDER BY id`,
        seeded.tenantId,
      );
      const reservations = await admin.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM inventory_reservations WHERE tenant_id = $1 ORDER BY id`,
        seeded.tenantId,
      );
      const movements = await admin.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM stock_movements WHERE tenant_id = $1 ORDER BY id`,
        seeded.tenantId,
      );
      const payments = await admin.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM payments WHERE tenant_id = $1 ORDER BY id`,
        seeded.tenantId,
      );
      const shipments = await admin.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM shipments WHERE tenant_id = $1 ORDER BY id`,
        seeded.tenantId,
      );
      const events = await admin.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT * FROM order_events WHERE tenant_id = $1 ORDER BY id`,
        seeded.tenantId,
      );
      return JSON.parse(
        JSON.stringify({
          order,
          items,
          history,
          inventory,
          reservations,
          movements,
          payments,
          shipments,
          events,
        }),
      );
    }

    const before = await operationalState();
    expect(await evaluator.evaluatePendingOrders()).toBe(1);
    const after = await operationalState();

    expect(after).toEqual(before);
    // The evaluation still happened: exactly one decision row exists.
    const row = await decisionRow(admin, seeded.order.id);
    expect(row).toBeTruthy();
    expect(row!.mode).toBe('shadow');
  });

  it('narrows reasons to the remaining gaps when the tenant has opted in', async () => {
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);
    await admin.$executeRawUnsafe(
      `INSERT INTO tenant_confirmation_preferences
         (id, tenant_id, automatic_confirmation_opt_in, created_at, updated_at)
       VALUES ($1, $2, true, now(), now())`,
      `pref-${seeded.tenantId}`,
      seeded.tenantId,
    );

    expect(await evaluator.evaluatePendingOrders()).toBe(1);
    const row = await decisionRow(admin, seeded.order.id);
    const reasons = row!.reason_codes as string[];
    expect(reasons).not.toContain('merchant_not_opted_in');
    expect(reasons).toContain('terms_not_snapshotted');
  });

  it('records reservation_not_active when stock backing was released before evaluation', async () => {
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);
    await admin.$executeRawUnsafe(
      `UPDATE inventory_reservations SET status = 'released', released_at = now()
        WHERE reference_id = $1 OR id IN (
          SELECT inventory_reservation_id FROM order_items WHERE order_id = $1
        )`,
      seeded.order.id,
    );

    expect(await evaluator.evaluatePendingOrders()).toBe(1);
    const row = await decisionRow(admin, seeded.order.id);
    expect((row!.reason_codes as string[]).includes('reservation_not_active')).toBe(true);
  });

  it('records unresolved_exception when the tenant carries governance flags', async () => {
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);
    await admin.tenantGovernanceFlag.create({
      data: {
        tenantId: seeded.tenantId,
        flag: 'manual_review',
        note: 'integration fixture',
        createdByAccountId: 'fixture-platform-account',
      },
    });

    expect(await evaluator.evaluatePendingOrders()).toBe(1);
    const row = await decisionRow(admin, seeded.order.id);
    expect((row!.reason_codes as string[]).includes('unresolved_exception')).toBe(true);
  });

  it('is idempotent: repeated passes never duplicate or rewrite the decision evidence', async () => {
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);

    expect(await evaluator.evaluatePendingOrders()).toBe(1);
    expect(await evaluator.evaluatePendingOrders()).toBe(0);
    const rows = await admin.$queryRawUnsafe<Array<{ count: bigint | number }>>(
      `SELECT count(*)::int AS count FROM order_confirmation_decisions WHERE order_id = $1`,
      seeded.order.id,
    );
    expect(Number(rows[0]!.count)).toBe(1);
  });

  it('two concurrent evaluators produce exactly one decision row', async () => {
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);
    const competitor = new ConfirmationShadowEvaluatorService(asPrismaService(admin));

    const results = await Promise.all([
      evaluator.evaluatePendingOrders(5),
      competitor.evaluatePendingOrders(5),
    ]);
    expect(Math.max(...results)).toBe(1);
    const rows = await admin.$queryRawUnsafe<Array<{ count: bigint | number }>>(
      `SELECT count(*)::int AS count FROM order_confirmation_decisions WHERE order_id = $1`,
      seeded.order.id,
    );
    expect(Number(rows[0]!.count)).toBe(1);
  });

  it('records evaluation_input_missing for orphan events without blocking healthy orders', async () => {
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);
    const second = await seedOrderWithEvent(admin, repository);

    // Remove the first order through the legitimate cascade path so its
    // event becomes an orphan exactly like operational repair would leave.
    await admin.$executeRawUnsafe(`DELETE FROM order_items WHERE order_id = $1`, seeded.order.id);
    await admin.$executeRawUnsafe(`DELETE FROM orders WHERE id = $1`, seeded.order.id);

    const count = await evaluator.evaluatePendingOrders(10);
    expect(count).toBe(2);

    const orphan = await decisionRow(admin, seeded.order.id);
    expect(orphan).toBeTruthy();
    expect((orphan!.reason_codes as string[]).includes('evaluation_input_missing')).toBe(true);

    const healthy = await decisionRow(admin, second.order.id);
    expect(healthy).toBeTruthy();
    expect((healthy!.reason_codes as string[]).includes('evaluation_input_missing')).toBe(false);
  });

  it('keeps decision evidence invisible to tenant actors under the restricted role', async () => {
    const repository = createPrivilegedOrderRepository(admin);
    const seeded = await seedOrderWithEvent(admin, repository);
    expect(await evaluator.evaluatePendingOrders()).toBe(1);

    const visible = await withOrderEventActorTransaction(
      restricted,
      { scope: 'tenant', accountId: 'fixture-account', tenantId: seeded.tenantId },
      async (tx) => {
        const rows = await tx.$queryRawUnsafe<Array<{ count: bigint | number }>>(
          `SELECT count(*)::int AS count FROM order_confirmation_decisions`,
        );
        return Number(rows[0]!.count);
      },
    ).catch(() => 'error');
    // Tenant actors receive either zero rows or a hard error; never evidence.
    expect(visible === 0 || visible === 'error').toBe(true);
  });
});
