/**
 * Read-only inventory operator diagnostics.
 *
 * @remarks
 * Projects what the first expiry sweep pass would do against the current
 * database without mutating anything, and audits custody invariants across
 * reservations, allocations, on-hand and movement evidence. Every query is
 * a SELECT; the script opens no transaction and writes nothing.
 *
 * Usage: DATABASE_URL=... npx ts-node apps/api/scripts/inventory-diagnostics.ts
 * Refuses non-localhost databases: diagnostics run against the environment
 * copy an operator explicitly points at, never an inferred production.
 */

import { createPrismaClient } from '@spareparts/db';

const ORDER_RESERVATION_HOLD_MS = 24 * 60 * 60 * 1000;
const SWEEP_BATCH_LIMIT = 50;

interface SweepProjectionRow {
  orderId: string;
  orderStatus: string;
  reservationCount: number;
  unitsReserved: number;
  expiryKind: 'explicit_expiry' | 'legacy_null_expiry';
  wouldCancel: boolean;
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL ?? '';
  if (!/localhost|127\.0\.0\.1/.test(databaseUrl)) {
    throw new Error('Diagnostics run against localhost copies only. Refusing.');
  }
  const prisma = createPrismaClient(databaseUrl);
  await prisma.$connect();

  try {
    console.log('=== Expiry sweep dry-run projection ===\n');

    // Mirror the sweep's exact candidate scan, read-only.
    const expiredCandidates = await prisma.inventoryReservation.findMany({
      where: {
        status: 'active',
        purpose: 'order',
        OR: [
          { expiresAt: { lt: new Date() } },
          {
            expiresAt: null,
            createdAt: { lt: new Date(Date.now() - ORDER_RESERVATION_HOLD_MS) },
          },
        ],
      },
      select: {
        id: true,
        referenceId: true,
        quantity: true,
        expiresAt: true,
        createdAt: true,
      },
      take: SWEEP_BATCH_LIMIT,
    });

    const orderItemIds = expiredCandidates
      .map((row) => row.referenceId)
      .filter((value): value is string => typeof value === 'string' && value.length > 0);

    const orderItems = orderItemIds.length
      ? await prisma.orderItem.findMany({
          where: { id: { in: orderItemIds } },
          select: { id: true, orderId: true },
        })
      : [];
    const orderIdByItem = new Map(orderItems.map((item) => [item.id, item.orderId]));
    const orderIds = [...new Set(orderItems.map((item) => item.orderId))];
    const orders = orderIds.length
      ? await prisma.order.findMany({
          where: { id: { in: orderIds } },
          select: { id: true, status: true, createdAt: true },
        })
      : [];
    const orderById = new Map(orders.map((order) => [order.id, order]));

    const byOrder = new Map<string, SweepProjectionRow>();
    for (const reservation of expiredCandidates) {
      const orderId = reservation.referenceId ? orderIdByItem.get(reservation.referenceId) : undefined;
      if (!orderId) continue;
      const order = orderById.get(orderId);
      if (!order) continue;
      const expiryKind = reservation.expiresAt ? 'explicit_expiry' : 'legacy_null_expiry';
      const existing = byOrder.get(orderId);
      if (existing) {
        existing.reservationCount += 1;
        existing.unitsReserved += reservation.quantity;
        if (existing.expiryKind !== expiryKind) existing.expiryKind = expiryKind;
      } else {
        byOrder.set(orderId, {
          orderId,
          orderStatus: order.status,
          reservationCount: 1,
          unitsReserved: reservation.quantity,
          expiryKind,
          wouldCancel: order.status === 'pending',
        });
      }
    }

    const projection = [...byOrder.values()];
    const wouldCancel = projection.filter((row) => row.wouldCancel);
    const protectedConfirmed = projection.filter(
      (row) => !row.wouldCancel && (row.orderStatus === 'confirmed' || row.orderStatus === 'in_progress'),
    );
    const otherStatus = projection.filter((row) => !row.wouldCancel && !protectedConfirmed.includes(row));

    console.log(`Expired active order-reservation rows in first batch: ${expiredCandidates.length}`);
    console.log(`Distinct orders affected: ${projection.length}`);
    console.log(
      `Would cancel (still pending): ${wouldCancel.length} orders, ` +
        `${wouldCancel.reduce((sum, row) => sum + row.unitsReserved, 0)} units released`,
    );
    console.log(
      `Protected in-flight orders (confirmed/in progress, never touched): ${protectedConfirmed.length}`,
    );
    console.log(`Terminal or otherwise ineligible orders skipped: ${otherStatus.length}`);
    console.log(
      `Legacy null-expiry rows in projection: ${
        expiredCandidates.filter((row) => row.expiresAt === null).length
      }`,
    );
    if (expiredCandidates.length >= SWEEP_BATCH_LIMIT) {
      console.log(
        `NOTE: batch is at the ${SWEEP_BATCH_LIMIT}-row pass limit; subsequent passes continue the remainder.`,
      );
    }
    for (const row of projection.slice(0, 12)) {
      console.log(
        `  order ${row.orderId.slice(-8)} status=${row.orderStatus} ` +
          `${row.wouldCancel ? 'WOULD-CANCEL' : 'protected'} units=${row.unitsReserved} ` +
          `reservations=${row.reservationCount} kind=${row.expiryKind}`,
      );
    }

    console.log('\n=== Custody audit: reservations vs reserved quantities ===\n');

    // Custody invariant: for every inventory row, reservedQuantity must equal
    // active reservation units plus unconsumed allocation backing. Drift means
    // availability is misstated; negative rows mean overselling risk.
    const rows = await prisma.$queryRaw<
      Array<{
        id: string;
        variant_id: string;
        on_hand: number;
        reserved: number;
        allocated: number;
        active_reservation_units: bigint;
        live_allocation_units: bigint;
      }>
    >`
      SELECT
        inv.id,
        inv.catalog_variant_id AS variant_id,
        inv.on_hand_quantity AS on_hand,
        inv.reserved_quantity AS reserved,
        inv.allocated_quantity AS allocated,
        COALESCE((
          SELECT SUM(r.quantity)::bigint
          FROM inventory_reservations r
          WHERE r.inventory_id = inv.id AND r.status = 'active'
        ), 0) AS active_reservation_units,
        COALESCE((
          SELECT SUM(a.quantity - a.consumed_quantity)::bigint
          FROM inventory_allocations a
          WHERE a.inventory_id = inv.id AND a.reversed_at IS NULL
        ), 0) AS live_allocation_units
      FROM inventory_items inv
      WHERE inv.reserved_quantity > 0
         OR inv.allocated_quantity > 0
         OR EXISTS (
           SELECT 1 FROM inventory_reservations r2
           WHERE r2.inventory_id = inv.id AND r2.status = 'active'
         )
         OR EXISTS (
           SELECT 1 FROM inventory_allocations a2
           WHERE a2.inventory_id = inv.id AND a2.reversed_at IS NULL
         )
      LIMIT 500`;

    interface RowDrift {
      inventoryRowId: string;
      variantId: string;
      onHand: number;
      reserved: number;
      expectedReserved: number;
      reservedDrift: number;
      allocated: number;
      expectedAllocated: number;
      allocatedDrift: number;
    }
    const drift: RowDrift[] = [];
    for (const row of rows) {
      const expectedReserved = Number(row.active_reservation_units);
      const expectedAllocated = Number(row.live_allocation_units);
      if (row.reserved !== expectedReserved || row.allocated !== expectedAllocated) {
        drift.push({
          inventoryRowId: row.id,
          variantId: row.variant_id,
          onHand: row.on_hand,
          reserved: row.reserved,
          expectedReserved,
          reservedDrift: row.reserved - expectedReserved,
          allocated: row.allocated,
          expectedAllocated,
          allocatedDrift: row.allocated - expectedAllocated,
        });
      }
    }

    console.log(`Inventory rows with custody evidence examined: ${rows.length}`);
    console.log(`Rows exactly consistent: ${rows.length - drift.length}`);
    console.log(`Rows with drift in either bucket: ${drift.length}`);
    for (const row of drift.slice(0, 10)) {
      console.log(
        `  row ${row.inventoryRowId.slice(-8)} onHand=${row.onHand} ` +
          `reserved=${row.reserved}/${row.expectedReserved} (drift ${row.reservedDrift > 0 ? '+' : ''}${row.reservedDrift}) ` +
          `allocated=${row.allocated}/${row.expectedAllocated} (drift ${row.allocatedDrift > 0 ? '+' : ''}${row.allocatedDrift})`,
      );
    }
    if (drift.length > 0) {
      console.log(
        '\nDrift interpretation: positive reserved drift overstates held stock ' +
          '(availability understated, wasteful but harmless); negative drift ' +
          'understates it (overselling risk). Allocation drift after the ' +
          'conversion fix should not grow: new-code conversions keep the ' +
          'invariant, while rows corrupted before the fix remain as recorded ' +
          'until their fulfillment lifecycle resolves them.',
      );
    }

    console.log('\n=== Custody audit: negative availability risk scan ===\n');
    const negative = await prisma.$queryRaw<Array<{ id: string; available: number }>>`
      SELECT inv.id, (inv.on_hand_quantity - inv.reserved_quantity - inv.allocated_quantity) AS available
      FROM inventory_items inv
      WHERE inv.on_hand_quantity - inv.reserved_quantity - inv.allocated_quantity < 0
      LIMIT 50`;
    console.log(`Rows with negative available quantity: ${negative.length}`);

    console.log('\n=== Historical drift: movement evidence reconciliation sample ===\n');
    const movementCount = await prisma.stockMovement.count();
    console.log(`Total inventory movement rows recorded: ${movementCount}`);
    console.log(
      'Movement rows are append-only evidence; reconciliation of movement sums ' +
        'against live quantities is valid only per lifecycle because allocation ' +
        'consumption converts reservations rather than reversing them.',
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
