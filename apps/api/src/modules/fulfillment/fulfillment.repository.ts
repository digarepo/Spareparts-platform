import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ulid } from 'ulid';
import {
  assertValidFulfillmentComposition,
  assertValidShipmentComposition,
  createFulfillmentTransitionEvent,
  createShipmentTransitionEvent,
} from '@spareparts/domains/fulfillment';
import type {
  AppendTrackingEventRequest,
  CreateFulfillmentRequest,
  CreateShipmentRequest,
  RecordDeliveryConfirmationRequest,
  RecordShipmentReturnRequest,
} from '@spareparts/contracts/fulfillment-delivery';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';

type Tx = Prisma.TransactionClient;

const fulfillmentInclude = {
  items: { orderBy: { createdAt: 'asc' as const } },
  statusHistory: { orderBy: { occurredAt: 'asc' as const } },
};

const shipmentInclude = {
  items: {
    orderBy: { createdAt: 'asc' as const },
    include: { returns: { orderBy: { createdAt: 'asc' as const } } },
  },
  statusHistory: { orderBy: { occurredAt: 'asc' as const } },
};

export type StoredFulfillment = Prisma.FulfillmentGetPayload<{
  include: typeof fulfillmentInclude;
}>;
export type StoredShipment = Prisma.ShipmentGetPayload<{ include: typeof shipmentInclude }>;

/**
 * Persistence boundary for tenant fulfillment operations.
 *
 * @remarks Every composition, transition, and inventory conversion occurs in
 * one transaction. Inventory allocations move reserved quantity to allocated
 * quantity at fulfillment creation. Permanent on-hand outflow is keyed on
 * custody transfer events: carrier quantities consume at shipment handoff
 * (quantity-precise), pickup quantities consume at collection completion. A
 * failed shipment changes transport status only — consumed stock stays
 * consumed while goods remain in carrier custody, and comes back solely
 * through explicit per-item return recording.
 */
@Injectable()
export class FulfillmentRepository {
  constructor(private readonly prisma: PrismaService) {}

  async listFulfillments(tenantId?: string): Promise<StoredFulfillment[]> {
    return this.prisma.db.fulfillment.findMany({
      where: tenantId ? { tenantId } : undefined,
      include: fulfillmentInclude,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  /** Paginated tenant fulfillment list with optional status and order-id filters. */
  async listTenantFulfillmentsPaginated(
    tenantId: string,
    options: { status?: string; search?: string; page: number; limit: number },
  ): Promise<{
    rows: Array<{
      id: string;
      orderId: string;
      fulfillmentMethod: string;
      status: string;
      itemCount: number;
      totalUnits: number;
      firstLine: { productName: string; variantName: string; quantity: number } | null;
      orderFulfillmentCount: number;
      createdAt: Date;
      updatedAt: Date;
    }>;
    total: number;
  }> {
    const where: Prisma.FulfillmentWhereInput = { tenantId };
    if (options.status) where.status = options.status;
    if (options.search) {
      where.OR = [
        { id: { contains: options.search, mode: 'insensitive' } },
        { orderId: { contains: options.search, mode: 'insensitive' } },
      ];
    }
    // Page contents and total read inside one RLS transaction so both come
    // from a single consistent snapshot under the caller's actor context.
    const [rows, total, splitCounts] = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        // Sequential within the transaction: interactive transactions ride
        // one connection, and concurrent dispatch trips the pg driver's
        // single-query-at-a-time contract.
        const rows = await tx.fulfillment.findMany({
          where,
          select: {
            id: true,
            orderId: true,
            fulfillmentMethod: true,
            status: true,
            createdAt: true,
            updatedAt: true,
            _count: { select: { items: true } },
            items: {
              select: {
                quantity: true,
                orderItem: { select: { productName: true, variantName: true } },
              },
              orderBy: { createdAt: 'asc' },
            },
          },
          orderBy: { createdAt: 'desc' },
          skip: (options.page - 1) * options.limit,
          take: options.limit,
        });
        const total = await tx.fulfillment.count({ where });
        // Split-job detection: live fulfillment count per order for the
        // page's orders, inside the same snapshot.
        const orderIds = [...new Set(rows.map((row) => row.orderId))];
        const splitCounts = orderIds.length
          ? await tx.fulfillment.groupBy({
              by: ['orderId'],
              where: { orderId: { in: orderIds }, status: { not: 'cancelled' } },
              _count: { _all: true },
            })
          : [];
        return [rows, total, splitCounts] as const;
      },
    );
    const splitCountByOrder = new Map(
      (splitCounts as Array<{ orderId: string; _count: { _all: number } }>).map((entry) => [
        entry.orderId,
        entry._count._all,
      ]),
    );
    return {
      rows: rows.map((row) => {
        const firstItem = row.items[0];
        return {
          id: row.id,
          orderId: row.orderId,
          fulfillmentMethod: row.fulfillmentMethod,
          status: row.status,
          itemCount: row._count.items,
          totalUnits: row.items.reduce((sum, item) => sum + item.quantity, 0),
          firstLine:
            firstItem && firstItem.orderItem
              ? {
                  productName: firstItem.orderItem.productName,
                  variantName: firstItem.orderItem.variantName,
                  quantity: firstItem.quantity,
                }
              : null,
          orderFulfillmentCount: splitCountByOrder.get(row.orderId) ?? 1,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        };
      }),
      total,
    };
  }

  async findFulfillment(id: string): Promise<StoredFulfillment | null> {
    return this.prisma.db.fulfillment.findFirst({
      where: { id },
      include: fulfillmentInclude,
    });
  }

  async createFulfillment(input: {
    tenantId: string;
    actorId: string;
    request: CreateFulfillmentRequest;
  }): Promise<StoredFulfillment> {
    const fulfillmentId = ulid();
    await this.prisma.db.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: input.request.orderId, tenantId: input.tenantId },
        include: { items: true },
      });
      if (!order) throw new Error('ORDER_NOT_FOUND');
      if (['cancelled', 'completed', 'failed', 'delivered'].includes(order.status)) {
        throw new Error('ORDER_NOT_FULFILLABLE');
      }

      const existing = await tx.fulfillmentItem.findMany({
        where: { fulfillment: { orderId: order.id, status: { not: 'cancelled' } } },
        select: { orderItemId: true, quantity: true },
      });
      try {
        assertValidFulfillmentComposition({
          orderLines: order.items.map((item) => ({ id: item.id, quantity: item.quantity })),
          requestedItems: input.request.items,
          existingItems: existing,
        });
      } catch (error) {
        throw new Error(`INVALID_COMPOSITION:${(error as Error).message}`, { cause: error });
      }

      await tx.fulfillment.create({
        data: {
          id: fulfillmentId,
          tenantId: input.tenantId,
          orderId: order.id,
          fulfillmentMethod: input.request.method,
        },
      });
      await tx.fulfillmentStatusHistory.create({
        data: {
          id: ulid(),
          fulfillmentId,
          tenantId: input.tenantId,
          toStatus: 'created',
          actorId: input.actorId,
          actorType: 'tenant',
          reason: input.request.reason,
        },
      });

      const orderItems = new Map(order.items.map((item) => [item.id, item]));
      for (const item of input.request.items) {
        const orderItem = orderItems.get(item.orderItemId);
        if (!orderItem) throw new Error('INVALID_COMPOSITION:unknown order line');
        const fulfillmentItemId = ulid();
        await tx.fulfillmentItem.create({
          data: {
            id: fulfillmentItemId,
            fulfillmentId,
            tenantId: input.tenantId,
            orderItemId: item.orderItemId,
            quantity: item.quantity,
          },
        });
        await this.consumeReservedInventory(tx, {
          tenantId: input.tenantId,
          orderItemId: orderItem.id,
          reservationId: orderItem.inventoryReservationId,
          quantity: item.quantity,
          fulfillmentItemId,
        });
      }
    });

    const created = await this.findFulfillment(fulfillmentId);
    if (!created) throw new Error('FULFILLMENT_NOT_FOUND_AFTER_CREATE');
    return created;
  }

  async transitionFulfillment(input: {
    id: string;
    status: Parameters<typeof createFulfillmentTransitionEvent>[0]['toStatus'];
    actorId: string;
    reason?: string;
  }): Promise<StoredFulfillment | null> {
    await this.prisma.db.$transaction(async (tx) => {
      const fulfillment = await tx.fulfillment.findFirst({
        where: { id: input.id },
        select: { id: true, status: true, fulfillmentMethod: true },
      });
      if (!fulfillment) return;

      try {
        createFulfillmentTransitionEvent({
          fromStatus: fulfillment.status as never,
          toStatus: input.status,
          actorId: input.actorId,
          reason: input.reason,
          method: fulfillment.fulfillmentMethod as never,
        });
      } catch (error) {
        throw new Error(`INVALID_TRANSITION:${(error as Error).message}`, { cause: error });
      }

      if (input.status === 'cancelled') {
        const activeShipments = await tx.shipment.count({
          where: { fulfillmentId: input.id, status: { not: 'failed' } },
        });
        if (activeShipments > 0) throw new Error('FULFILLMENT_HAS_ACTIVE_SHIPMENTS');
        await this.reverseFulfillmentAllocations(tx, input.id);
      }

      if (input.status === 'completed') {
        if (fulfillment.fulfillmentMethod === 'in_store_pickup') {
          // Pickup custody transfer is the collection itself: completion is
          // the single irreversible handover declaration, so consumption
          // happens here. Carrier quantities consume at shipment handoff
          // instead — see transitionShipment.
          await this.consumeFulfilledInventory(tx, input.id, input.actorId);
        } else {
          await this.assertFullyDispatched(tx, input.id);
        }
      }

      const updated = await tx.fulfillment.updateMany({
        where: { id: input.id, status: fulfillment.status },
        data: { status: input.status },
      });
      if (updated.count !== 1) throw new Error('CONCURRENT_FULFILLMENT_MODIFICATION');
      const tenantId = (
        await tx.fulfillment.findUniqueOrThrow({
          where: { id: input.id },
          select: { tenantId: true },
        })
      ).tenantId;
      await tx.fulfillmentStatusHistory.create({
        data: {
          id: ulid(),
          fulfillmentId: input.id,
          tenantId,
          fromStatus: fulfillment.status,
          toStatus: input.status,
          actorId: input.actorId,
          actorType: 'tenant',
          reason: input.reason,
        },
      });
    });
    return this.findFulfillment(input.id);
  }

  async listShipments(tenantId?: string, fulfillmentId?: string): Promise<StoredShipment[]> {
    return this.prisma.db.shipment.findMany({
      where: {
        ...(tenantId ? { tenantId } : {}),
        ...(fulfillmentId ? { fulfillmentId } : {}),
      },
      include: shipmentInclude,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async findShipment(id: string): Promise<StoredShipment | null> {
    return this.prisma.db.shipment.findFirst({ where: { id }, include: shipmentInclude });
  }

  async createShipment(input: {
    tenantId: string;
    actorId: string;
    request: CreateShipmentRequest;
  }): Promise<StoredShipment> {
    const shipmentId = ulid();
    await this.prisma.db.$transaction(async (tx) => {
      const fulfillment = await tx.fulfillment.findFirst({
        where: { id: input.request.fulfillmentId, tenantId: input.tenantId },
        include: { items: true },
      });
      if (!fulfillment) throw new Error('FULFILLMENT_NOT_FOUND');
      if (fulfillment.fulfillmentMethod !== 'carrier_delivery') {
        throw new Error('FULFILLMENT_METHOD_NOT_SHIPPABLE');
      }
      if (!['packed', 'dispatched'].includes(fulfillment.status)) {
        throw new Error('FULFILLMENT_NOT_READY_FOR_SHIPMENT');
      }

      const existing = await tx.shipmentItem.findMany({
        where: { shipment: { fulfillmentId: fulfillment.id, status: { not: 'failed' } } },
        select: { fulfillmentItemId: true, quantity: true },
      });
      try {
        assertValidShipmentComposition({
          fulfillmentItems: fulfillment.items.map((item) => ({
            id: item.id,
            quantity: item.quantity,
          })),
          requestedItems: input.request.items,
          existingItems: existing,
        });
      } catch (error) {
        throw new Error(`INVALID_COMPOSITION:${(error as Error).message}`, { cause: error });
      }

      await tx.shipment.create({
        data: {
          id: shipmentId,
          tenantId: input.tenantId,
          fulfillmentId: fulfillment.id,
          carrier: input.request.carrier,
          trackingNumber: input.request.trackingNumber,
          shippingService: input.request.shippingService,
        },
      });
      await tx.shipmentStatusHistory.create({
        data: {
          id: ulid(),
          shipmentId,
          tenantId: input.tenantId,
          toStatus: 'created',
          actorId: input.actorId,
          actorType: 'tenant',
          reason: input.request.reason,
        },
      });
      for (const item of input.request.items) {
        await tx.shipmentItem.create({
          data: {
            id: ulid(),
            shipmentId,
            tenantId: input.tenantId,
            fulfillmentItemId: item.fulfillmentItemId,
            quantity: item.quantity,
          },
        });
      }
    });

    const created = await this.findShipment(shipmentId);
    if (!created) throw new Error('SHIPMENT_NOT_FOUND_AFTER_CREATE');
    return created;
  }

  async transitionShipment(input: {
    id: string;
    status: Parameters<typeof createShipmentTransitionEvent>[0]['toStatus'];
    actorId: string;
    reason?: string;
  }): Promise<StoredShipment | null> {
    await this.prisma.db.$transaction(async (tx) => {
      const shipment = await tx.shipment.findFirst({
        where: { id: input.id },
        select: { id: true, status: true, tenantId: true },
      });
      if (!shipment) return;
      try {
        createShipmentTransitionEvent({
          fromStatus: shipment.status as never,
          toStatus: input.status,
          actorId: input.actorId,
          reason: input.reason,
        });
      } catch (error) {
        throw new Error(`INVALID_TRANSITION:${(error as Error).message}`, { cause: error });
      }

      // Physical outflow: carrier handoff is the custody transfer declaration.
      // Stock consumption happens exactly here — the shipment's quantities
      // convert from allocated to a permanent on-hand reduction. The handoff
      // transition is single-entry, which makes consumption exactly-once by
      // construction. Quantities not yet handed over stay allocated, so
      // availability remains correct while goods wait for transport.
      if (input.status === 'handed_to_carrier') {
        await this.consumeShippedInventory(tx, input.id, input.actorId);
      }

      // Transport failure changes custody intent only, not physical custody:
      // the goods remain with the carrier (lost, damaged, or in return
      // transit), so consumed quantities stay consumed. Stock comes back
      // solely through explicit per-item return recording once goods are
      // physically received and inspected — see recordShipmentReturn.
      // Failure directly from creation never consumed anything.

      const updated = await tx.shipment.updateMany({
        where: { id: input.id, status: shipment.status },
        data: { status: input.status },
      });
      if (updated.count !== 1) throw new Error('CONCURRENT_SHIPMENT_MODIFICATION');
      await tx.shipmentStatusHistory.create({
        data: {
          id: ulid(),
          shipmentId: input.id,
          tenantId: shipment.tenantId,
          fromStatus: shipment.status,
          toStatus: input.status,
          actorId: input.actorId,
          actorType: 'tenant',
          reason: input.reason,
        },
      });
    });
    return this.findShipment(input.id);
  }

  async appendTrackingEvent(input: {
    shipmentId: string;
    actorId: string;
    request: AppendTrackingEventRequest;
  }) {
    const shipment = await this.prisma.db.shipment.findFirst({
      where: { id: input.shipmentId },
      select: { id: true },
    });
    if (!shipment) return null;
    return this.prisma.db.trackingEvent.create({
      data: {
        id: ulid(),
        shipmentId: input.shipmentId,
        eventType: input.request.eventType,
        eventTime: input.request.eventTime ? new Date(input.request.eventTime) : new Date(),
        location: input.request.location,
        description: input.request.description,
        recordedBy: input.actorId,
        actorType: 'tenant',
      },
    });
  }

  async getTracking(shipmentId: string) {
    const [events, deliveryConfirmation] = await Promise.all([
      this.prisma.db.trackingEvent.findMany({
        where: { shipmentId },
        orderBy: [{ eventTime: 'asc' }, { recordedAt: 'asc' }],
      }),
      this.prisma.db.deliveryConfirmation.findFirst({ where: { shipmentId } }),
    ]);
    return { events, deliveryConfirmation };
  }

  async recordDeliveryConfirmation(input: {
    shipmentId: string;
    actorId: string;
    request: RecordDeliveryConfirmationRequest;
  }) {
    return this.prisma.db.$transaction(async (tx) => {
      const shipment = await tx.shipment.findFirst({
        where: { id: input.shipmentId },
        select: { id: true, status: true },
      });
      if (!shipment) return null;
      const existing = await tx.deliveryConfirmation.findFirst({
        where: { shipmentId: input.shipmentId },
        select: { id: true },
      });
      if (shipment.status !== 'delivered') throw new Error('SHIPMENT_NOT_DELIVERED');
      if (existing) throw new Error('DELIVERY_CONFIRMATION_EXISTS');
      return tx.deliveryConfirmation.create({
        data: {
          id: ulid(),
          shipmentId: input.shipmentId,
          deliveredAt: input.request.deliveredAt ? new Date(input.request.deliveredAt) : new Date(),
          recipientName: input.request.recipientName,
          proofOfDelivery: input.request.proofOfDelivery as Prisma.InputJsonValue | undefined,
          recordedBy: input.actorId,
          actorType: 'tenant',
        },
      });
    });
  }

  /**
   * Consumes the shipped quantities of one shipment as permanent stock
   * outflow at carrier handoff. Each decrement is guarded on sufficient
   * on-hand and allocated quantity, so corruption fails closed inside the
   * transition transaction. Partial shipments consume partially; the
   * allocation row tracks quantity-precise consumption and is marked
   * consumedAt only once its full quantity has left the building.
   */
  private async consumeShippedInventory(
    tx: Tx,
    shipmentId: string,
    actorId: string,
  ): Promise<void> {
    const shipment = await tx.shipment.findUniqueOrThrow({
      where: { id: shipmentId },
      select: { tenantId: true, items: { select: { fulfillmentItemId: true, quantity: true } } },
    });

    for (const item of shipment.items) {
      const allocation = await tx.inventoryAllocation.findFirst({
        where: { referenceId: item.fulfillmentItemId, reversedAt: null },
      });
      if (!allocation) throw new Error('INVENTORY_CONSUMPTION_FAILED');
      const remaining = allocation.quantity - allocation.consumedQuantity;
      if (item.quantity > remaining) throw new Error('INVENTORY_CONSUMPTION_FAILED');

      const consumed = await tx.inventoryItem.updateMany({
        where: {
          id: allocation.inventoryId,
          tenantId: shipment.tenantId,
          allocatedQuantity: { gte: item.quantity },
          onHandQuantity: { gte: item.quantity },
        },
        data: {
          allocatedQuantity: { decrement: item.quantity },
          onHandQuantity: { decrement: item.quantity },
        },
      });
      if (consumed.count !== 1) throw new Error('INVENTORY_CONSUMPTION_FAILED');

      const consumedQuantity = allocation.consumedQuantity + item.quantity;
      await tx.inventoryAllocation.update({
        where: { id: allocation.id },
        data: {
          consumedQuantity,
          consumedAt: consumedQuantity === allocation.quantity ? new Date() : null,
        },
      });

      await tx.stockMovement.create({
        data: {
          id: ulid(),
          tenantId: shipment.tenantId,
          inventoryId: allocation.inventoryId,
          movementType: 'decrease',
          quantity: item.quantity,
          reason: 'Shipment handed to carrier, stock consumed',
          referenceId: allocation.id,
          initiatedBy: actorId,
        },
      });
    }
  }

  /**
   * Records the physical outcome of goods on a failed shipment. Returns are
   * the only path that brings consumed shipment quantities back: `restocked`
   * units were physically received and inspected, so on-hand and allocated
   * increase together and the allocation's consumed quantity unwinds, making
   * the units eligible for a replacement shipment. `damaged` and `lost`
   * dispositions are writeoffs — the units stay consumed permanently and the
   * return row is the audit record. Cumulative recorded quantity per shipment
   * item is capped at the shipped quantity inside an advisory lock, so
   * concurrent recordings cannot over-return.
   */
  async recordShipmentReturn(input: {
    tenantId: string;
    actorId: string;
    shipmentId: string;
    request: RecordShipmentReturnRequest;
  }): Promise<StoredShipment | null> {
    await this.prisma.db.$transaction(async (tx) => {
      const shipment = await tx.shipment.findFirst({
        where: { id: input.shipmentId, tenantId: input.tenantId },
        select: { id: true, status: true, tenantId: true, fulfillmentId: true },
      });
      if (!shipment) return;
      if (shipment.status !== 'failed') throw new Error('SHIPMENT_NOT_RETURNABLE');

      const reachedCarrier = await tx.shipmentStatusHistory.findFirst({
        where: { shipmentId: shipment.id, toStatus: 'handed_to_carrier' },
        select: { id: true },
      });
      if (!reachedCarrier) throw new Error('SHIPMENT_NEVER_DISPATCHED');

      const shipmentItems = await tx.shipmentItem.findMany({
        where: { shipmentId: shipment.id },
        select: { id: true, fulfillmentItemId: true, quantity: true },
      });
      const itemsById = new Map(shipmentItems.map((item) => [item.id, item]));

      const fulfillment = await tx.fulfillment.findUniqueOrThrow({
        where: { id: shipment.fulfillmentId },
        select: { status: true },
      });
      const obligationActive = !['cancelled', 'completed'].includes(fulfillment.status);

      for (const item of input.request.items) {
        const shipmentItem = itemsById.get(item.shipmentItemId);
        if (!shipmentItem) throw new Error('SHIPMENT_RETURN_ITEM_NOT_FOUND');

        // Serialize cumulative return recordings for this shipment item so
        // concurrent receipts cannot overshoot the shipped quantity.
        await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${shipmentItem.id}, 0))) AS acquisition`;
        const prior = await tx.shipmentItemReturn.aggregate({
          where: { shipmentItemId: shipmentItem.id },
          _sum: { quantity: true },
        });
        const alreadyReturned = prior._sum.quantity ?? 0;
        if (alreadyReturned + item.quantity > shipmentItem.quantity) {
          throw new Error('SHIPMENT_RETURN_EXCEEDS_SHIPPED');
        }

        await tx.shipmentItemReturn.create({
          data: {
            id: ulid(),
            tenantId: shipment.tenantId,
            shipmentItemId: shipmentItem.id,
            quantity: item.quantity,
            disposition: item.disposition,
            actorId: input.actorId,
            actorType: 'tenant',
            reason: input.request.reason,
          },
        });

        if (item.disposition === 'restocked') {
          await this.restockReturnedQuantity(tx, {
            tenantId: shipment.tenantId,
            fulfillmentItemId: shipmentItem.fulfillmentItemId,
            quantity: item.quantity,
            obligationActive,
            actorId: input.actorId,
          });
        }
      }
    });
    return this.findShipment(input.shipmentId);
  }

  /**
   * Brings physically returned and inspected units back into stock. While the
   * parent fulfillment obligation is still active the units return to
   * allocated state (on-hand and allocated increase together, consumed
   * quantity unwinds) so a replacement shipment can carry them. Once the
   * obligation is dead — the fulfillment was cancelled or completed — the
   * units return to plain on-hand stock only.
   */
  private async restockReturnedQuantity(
    tx: Tx,
    input: {
      tenantId: string;
      fulfillmentItemId: string;
      quantity: number;
      obligationActive: boolean;
      actorId: string;
    },
  ): Promise<void> {
    const allocation = await tx.inventoryAllocation.findFirst({
      where: { referenceId: input.fulfillmentItemId },
    });
    if (!allocation) throw new Error('INVENTORY_RESTORATION_FAILED');

    const returnToAllocation = input.obligationActive && allocation.reversedAt === null;
    if (returnToAllocation && input.quantity > allocation.consumedQuantity) {
      throw new Error('INVENTORY_RESTORATION_FAILED');
    }

    await tx.inventoryItem.updateMany({
      where: { id: allocation.inventoryId, tenantId: input.tenantId },
      data: {
        onHandQuantity: { increment: input.quantity },
        allocatedQuantity: returnToAllocation ? { increment: input.quantity } : undefined,
      },
    });

    if (returnToAllocation) {
      const consumedQuantity = allocation.consumedQuantity - input.quantity;
      await tx.inventoryAllocation.update({
        where: { id: allocation.id },
        data: {
          consumedQuantity,
          consumedAt: consumedQuantity === allocation.quantity ? allocation.consumedAt : null,
        },
      });
    }

    await tx.stockMovement.create({
      data: {
        id: ulid(),
        tenantId: input.tenantId,
        inventoryId: allocation.inventoryId,
        movementType: 'increase',
        quantity: input.quantity,
        reason: 'Failed shipment goods returned and restocked',
        reasonCode: 'return',
        referenceId: allocation.id,
        initiatedBy: input.actorId,
      },
    });
  }

  /**
   * Guards carrier fulfillment completion: every unreversed allocation must
   * be fully consumed, meaning all fulfillment quantities physically left
   * through carrier handoff. Completion without full dispatch would strand
   * allocated stock permanently, so the transition fails closed.
   */
  private async assertFullyDispatched(tx: Tx, fulfillmentId: string): Promise<void> {
    const fulfillment = await tx.fulfillment.findUniqueOrThrow({
      where: { id: fulfillmentId },
      select: { items: { select: { id: true } } },
    });
    for (const item of fulfillment.items) {
      const allocations = await tx.inventoryAllocation.findMany({
        where: { referenceId: item.id, reversedAt: null },
        select: { quantity: true, consumedQuantity: true },
      });
      for (const allocation of allocations) {
        if (allocation.consumedQuantity !== allocation.quantity) {
          throw new Error('FULFILLMENT_NOT_FULLY_DISPATCHED');
        }
      }
    }
  }

  /**
   * Consumes every unreversed allocation of a completing pickup fulfillment
   * as permanent stock outflow. Each decrement is guarded on sufficient
   * allocated quantity, so corruption fails closed inside the transition
   * transaction rather than producing negative or drifting stock. The
   * completion transition is terminal and single-entry, which makes this
   * exactly-once by construction.
   */
  private async consumeFulfilledInventory(
    tx: Tx,
    fulfillmentId: string,
    actorId: string,
  ): Promise<void> {
    const fulfillment = await tx.fulfillment.findUniqueOrThrow({
      where: { id: fulfillmentId },
      select: {
        tenantId: true,
        items: { select: { id: true } },
      },
    });

    for (const item of fulfillment.items) {
      const allocations = await tx.inventoryAllocation.findMany({
        where: { referenceId: item.id, reversedAt: null, consumedAt: null },
      });
      for (const allocation of allocations) {
        const consumed = await tx.inventoryItem.updateMany({
          where: {
            id: allocation.inventoryId,
            tenantId: fulfillment.tenantId,
            allocatedQuantity: { gte: allocation.quantity },
            onHandQuantity: { gte: allocation.quantity },
          },
          data: {
            allocatedQuantity: { decrement: allocation.quantity },
            onHandQuantity: { decrement: allocation.quantity },
          },
        });
        if (consumed.count !== 1) throw new Error('INVENTORY_CONSUMPTION_FAILED');

        await tx.inventoryAllocation.update({
          where: { id: allocation.id },
          data: { consumedAt: new Date() },
        });

        await tx.stockMovement.create({
          data: {
            id: ulid(),
            tenantId: fulfillment.tenantId,
            inventoryId: allocation.inventoryId,
            movementType: 'decrease',
            quantity: allocation.quantity,
            reason: 'Fulfillment completed, stock consumed',
            referenceId: allocation.id,
            initiatedBy: actorId,
          },
        });
      }
    }
  }

  /**
   * Reverses unconsumed fulfillment allocations as a compensating inventory
   * action. If the order obligation is still active, quantity returns to the
   * reservation so a replacement fulfillment can be created; if the order was
   * cancelled independently, quantity simply leaves allocated state.
   */
  private async reverseFulfillmentAllocations(tx: Tx, fulfillmentId: string): Promise<void> {
    const fulfillment = await tx.fulfillment.findUniqueOrThrow({
      where: { id: fulfillmentId },
      select: {
        tenantId: true,
        order: { select: { status: true } },
        items: { select: { id: true, orderItemId: true } },
      },
    });
    const keepReserved = fulfillment.order.status !== 'cancelled';

    for (const item of fulfillment.items) {
      const allocations = await tx.inventoryAllocation.findMany({
        where: { referenceId: item.id, reversedAt: null, consumedAt: null },
      });
      for (const allocation of allocations) {
        // Only the unconsumed remainder still sits in allocated state;
        // consumed quantities either left permanently or were already
        // restored by shipment failure compensation.
        const remainder = allocation.quantity - allocation.consumedQuantity;
        if (remainder > 0) {
          const inventoryReversal = await tx.inventoryItem.updateMany({
            where: {
              id: allocation.inventoryId,
              tenantId: fulfillment.tenantId,
              allocatedQuantity: { gte: remainder },
            },
            data: {
              allocatedQuantity: { decrement: remainder },
              reservedQuantity: keepReserved ? { increment: remainder } : undefined,
            },
          });
          if (inventoryReversal.count !== 1)
            throw new Error('INVENTORY_ALLOCATION_REVERSAL_FAILED');
        }
        await tx.inventoryAllocation.update({
          where: { id: allocation.id },
          data: { reversedAt: new Date() },
        });

        if (keepReserved) {
          const orderItem = await tx.orderItem.findUnique({
            where: { id: item.orderItemId },
            select: { inventoryReservationId: true },
          });
          if (orderItem?.inventoryReservationId) {
            await tx.inventoryReservation.updateMany({
              where: { id: orderItem.inventoryReservationId, tenantId: fulfillment.tenantId },
              data: { status: 'active' },
            });
          }
        }
      }
    }
  }

  private async consumeReservedInventory(
    tx: Tx,
    input: {
      tenantId: string;
      orderItemId: string;
      reservationId: string | null;
      quantity: number;
      fulfillmentItemId: string;
    },
  ): Promise<void> {
    if (!input.reservationId) throw new Error('INVENTORY_RESERVATION_REQUIRED');
    const reservation = await tx.inventoryReservation.findFirst({
      where: { id: input.reservationId, tenantId: input.tenantId },
    });
    if (!reservation || reservation.status !== 'active') {
      throw new Error('INVENTORY_RESERVATION_UNAVAILABLE');
    }

    const orderFulfillmentItems = await tx.fulfillmentItem.findMany({
      where: { orderItemId: input.orderItemId },
      select: { id: true },
    });
    // Conversion bookkeeping counts every non-reversed allocation, consumed
    // or not. Consumption finalizes the reservation's backing units rather
    // than freeing them; excluding consumed allocations both weakens the
    // over-allocation guard and strands fully committed reservations in
    // active state forever once an earlier split unit is handed over. Only
    // reversed allocations return their units to the reservation side.
    const committedAllocations = await tx.inventoryAllocation.findMany({
      where: {
        referenceId: { in: orderFulfillmentItems.map((item) => item.id) },
        reversedAt: null,
      },
      select: { quantity: true },
    });
    const allocated = committedAllocations.reduce(
      (total, allocation) => total + allocation.quantity,
      0,
    );
    if (allocated + input.quantity > reservation.quantity) {
      throw new Error('INVENTORY_ALLOCATION_EXCEEDS_RESERVATION');
    }

    const updated = await tx.inventoryItem.updateMany({
      where: {
        id: reservation.inventoryId,
        tenantId: input.tenantId,
        reservedQuantity: { gte: input.quantity },
      },
      data: {
        reservedQuantity: { decrement: input.quantity },
        allocatedQuantity: { increment: input.quantity },
      },
    });
    if (updated.count !== 1) throw new Error('INSUFFICIENT_RESERVED_INVENTORY');

    await tx.inventoryAllocation.create({
      data: {
        id: ulid(),
        tenantId: input.tenantId,
        inventoryId: reservation.inventoryId,
        quantity: input.quantity,
        purpose: 'fulfillment',
        referenceId: input.fulfillmentItemId,
      },
    });

    if (allocated + input.quantity === reservation.quantity) {
      await tx.inventoryReservation.updateMany({
        where: { id: reservation.id, tenantId: input.tenantId, status: 'active' },
        data: { status: 'converted' },
      });
    }
  }
}
