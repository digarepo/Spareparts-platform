import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { OrderRepository } from '../repositories/order.repository';
import { createPrivilegedOrderRepository } from './order-event-test-support';
import { OrderReservationExpiryScheduler } from '../order-reservation-expiry.scheduler';
import { cartQuoteFingerprint } from '../services/order-totals';

const TEST_DB_PATH = new URL(
  process.env.TEST_DATABASE_URL ||
    'postgresql://test_spareparts:test_spareparts@localhost:5433/test_spareparts',
).pathname;
const ADMIN_DATABASE_URL =
  process.env.SEED_DATABASE_URL ||
  (process.env.DATABASE_URL
    ? process.env.DATABASE_URL.replace(/\/[^/?]+(\?.*)?$/, TEST_DB_PATH)
    : undefined);

const address = {
  fullName: 'Expiry Buyer',
  phoneNumber: '+251911234567',
  region: 'Addis Ababa',
  city: 'Addis Ababa',
  subCity: 'Bole',
  woreda: '03',
  streetAddress: 'Expiry Street',
};

describe('Order reservation expiry sweep', () => {
  let prisma: PrismaClient;
  let repository: OrderRepository;
  let scheduler: OrderReservationExpiryScheduler;

  beforeAll(async () => {
    if (!ADMIN_DATABASE_URL) {
      throw new Error('DATABASE_URL or SEED_DATABASE_URL is required for privileged fixtures');
    }
    prisma = createPrismaClient(ADMIN_DATABASE_URL);
    await prisma.$connect();
    repository = createPrivilegedOrderRepository(prisma);
    scheduler = new OrderReservationExpiryScheduler(
      { db: prisma } as unknown as ConstructorParameters<typeof OrderReservationExpiryScheduler>[0],
      repository,
    );
  });

  beforeEach(async () => {
    await prisma.$executeRaw`DELETE FROM order_status_history`;
    await prisma.$executeRaw`DELETE FROM order_items`;
    await prisma.$executeRaw`DELETE FROM orders`;
    await prisma.$executeRaw`DELETE FROM cart_status_history`;
    await prisma.$executeRaw`DELETE FROM cart_items`;
    await prisma.$executeRaw`DELETE FROM carts`;
    await prisma.$executeRaw`DELETE FROM inventory_audit_events`;
    await prisma.$executeRaw`DELETE FROM stock_movements`;
    await prisma.$executeRaw`DELETE FROM inventory_allocations`;
    await prisma.$executeRaw`DELETE FROM inventory_reservations`;
    await prisma.$executeRaw`DELETE FROM inventory_items`;
    await prisma.$executeRaw`DELETE FROM "Tenant"`;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function seedExpiredOrder(options: { expired: boolean; orderStatus?: string }) {
    const tenantId = ulid();
    const customerId = ulid();
    const variantId = ulid();
    const cartId = ulid();

    await prisma.tenant.create({ data: { id: tenantId, name: 'Expiry Tenant' } });
    await prisma.inventoryItem.create({
      data: {
        id: ulid(),
        tenantId,
        catalogVariantId: variantId,
        onHandQuantity: 5,
        reservedQuantity: 0,
        allocatedQuantity: 0,
        isActive: true,
        isSellable: true,
      },
    });
    await prisma.cart.create({
      data: {
        id: cartId,
        customerId,
        tenantId,
        status: 'active',
        currency: 'ETB',
        subtotalAmount: '100.00',
        totalItems: 1,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await prisma.cartItem.create({
      data: {
        id: ulid(),
        cartId,
        customerId,
        tenantId,
        catalogVariantId: variantId,
        quantity: 1,
        observedUnitPrice: '100.00',
        lineTotal: '100.00',
        productName: 'Brake pads',
        variantName: 'Standard',
        priceCapturedAt: new Date(),
      },
    });

    const items = await prisma.cartItem.findMany({ where: { cartId } });
    const order = await repository.createOrderFromCart({
      cartId,
      customerId,
      tenantId,
      shippingAddress: address,
      billingAddress: address,
      quoteFingerprint: cartQuoteFingerprint({
        cartId,
        tenantId,
        items: items.map((item) => ({
          id: item.id,
          variantId: item.catalogVariantId,
          quantity: item.quantity,
          unitPrice: item.observedUnitPrice,
        })),
      }),
    });

    if (!options.expired) {
      // Fresh reservations are far in the future by construction; nothing to do.
    } else {
      await prisma.inventoryReservation.updateMany({
        where: { referenceId: order.items[0]?.id },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });
    }
    if (options.orderStatus && options.orderStatus !== 'pending') {
      await prisma.order.update({ where: { id: order.id }, data: { status: options.orderStatus } });
    }
    return { tenantId, customerId, variantId, order };
  }

  it('cancels an abandoned pending order and releases its stock backing', async () => {
    const fixture = await seedExpiredOrder({ expired: true });

    const result = await scheduler.runExpiryPass();

    expect(result.cancelled).toContain(fixture.order.id);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: fixture.order.id } });
    expect(order.status).toBe('cancelled');

    const inventory = await prisma.inventoryItem.findFirstOrThrow({
      where: { tenantId: fixture.tenantId, catalogVariantId: fixture.variantId },
    });
    expect(inventory.reservedQuantity).toBe(0);
    expect(inventory.onHandQuantity).toBe(5);

    const reservation = await prisma.inventoryReservation.findUniqueOrThrow({
      where: { id: fixture.order.items[0]?.inventoryReservationId ?? '' },
    });
    expect(reservation.status).toBe('released');

    const history = await prisma.orderStatusHistory.findFirstOrThrow({
      where: { orderId: fixture.order.id, newStatus: 'cancelled' },
    });
    expect(history.actorType).toBe('system');
  });

  it('treats legacy null-expiry reservations older than the standard hold as expired', async () => {
    // Reservations written before the expiry design carry no expiresAt
    // marker. Without hold-based interpretation they leak stock forever,
    // because the sweep's expiry filter can never match a null timestamp.
    const fixture = await seedExpiredOrder({ expired: false });
    await prisma.inventoryReservation.updateMany({
      where: { referenceId: fixture.order.items[0]?.id },
      data: {
        expiresAt: null,
        createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
      },
    });

    const result = await scheduler.runExpiryPass();

    expect(result.cancelled).toContain(fixture.order.id);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: fixture.order.id } });
    expect(order.status).toBe('cancelled');
  });

  it('leaves recent null-expiry reservations within the hold untouched', async () => {
    const fixture = await seedExpiredOrder({ expired: false });
    await prisma.inventoryReservation.updateMany({
      where: { referenceId: fixture.order.items[0]?.id },
      data: { expiresAt: null },
    });

    const result = await scheduler.runExpiryPass();

    expect(result.cancelled).not.toContain(fixture.order.id);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: fixture.order.id } });
    expect(order.status).toBe('pending');
  });

  it('never cancels a confirmed order even when its reservation is expired', async () => {
    const fixture = await seedExpiredOrder({ expired: true, orderStatus: 'confirmed' });

    const result = await scheduler.runExpiryPass();

    expect(result.cancelled).not.toContain(fixture.order.id);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: fixture.order.id } });
    expect(order.status).toBe('confirmed');
    const inventory = await prisma.inventoryItem.findFirstOrThrow({
      where: { tenantId: fixture.tenantId, catalogVariantId: fixture.variantId },
    });
    expect(inventory.reservedQuantity).toBe(1);
  });

  it('leaves unexpired reservations untouched', async () => {
    const fixture = await seedExpiredOrder({ expired: false });

    const result = await scheduler.runExpiryPass();

    expect(result.cancelled).toHaveLength(0);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: fixture.order.id } });
    expect(order.status).toBe('pending');
    const inventory = await prisma.inventoryItem.findFirstOrThrow({
      where: { tenantId: fixture.tenantId, catalogVariantId: fixture.variantId },
    });
    expect(inventory.reservedQuantity).toBe(1);
  });

  it('is idempotent across consecutive passes', async () => {
    await seedExpiredOrder({ expired: true });

    const first = await scheduler.runExpiryPass();
    const second = await scheduler.runExpiryPass();

    expect(first.cancelled).toHaveLength(1);
    expect(second.cancelled).toHaveLength(0);
    expect(await prisma.order.count({ where: { status: 'cancelled' } })).toBe(1);
  });
});
