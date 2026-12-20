import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { ConflictException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { OrderRepository } from '../repositories/order.repository';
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
  fullName: 'Integration Buyer',
  phoneNumber: '+251911234567',
  region: 'Addis Ababa',
  city: 'Addis Ababa',
  subCity: 'Bole',
  woreda: '03',
  streetAddress: 'Integration Street',
};

describe('Order inventory integration', () => {
  let prisma: PrismaClient;
  let repository: OrderRepository;

  beforeAll(async () => {
    if (!ADMIN_DATABASE_URL) {
      throw new Error('DATABASE_URL or SEED_DATABASE_URL is required for privileged fixtures');
    }
    prisma = createPrismaClient(ADMIN_DATABASE_URL);
    await prisma.$connect();
    repository = new OrderRepository({
      db: prisma,
    } as unknown as ConstructorParameters<typeof OrderRepository>[0]);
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
    await prisma.$executeRaw`DELETE FROM inventory_reservations`;
    await prisma.$executeRaw`DELETE FROM inventory_items`;
    await prisma.$executeRaw`DELETE FROM "Tenant"`;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function seedInventoryCart(options: {
    stock: number;
    quantity: number;
    customerId?: string;
    tenantId?: string;
    variantId?: string;
  }) {
    const tenantId = options.tenantId ?? ulid();
    const customerId = options.customerId ?? ulid();
    const variantId = options.variantId ?? ulid();
    const cartId = ulid();

    await prisma.tenant.create({ data: { id: tenantId, name: 'Inventory Tenant' } });
    await prisma.inventoryItem.create({
      data: {
        id: ulid(),
        tenantId,
        catalogVariantId: variantId,
        onHandQuantity: options.stock,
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
        subtotalAmount: (100 * options.quantity).toFixed(2),
        totalItems: options.quantity,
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
        quantity: options.quantity,
        observedUnitPrice: '100.00',
        lineTotal: (100 * options.quantity).toFixed(2),
        productName: 'Brake pads',
        variantName: 'Standard',
        priceCapturedAt: new Date(),
      },
    });

    return { tenantId, customerId, variantId, cartId };
  }

  function checkoutData(
    cartId: string,
    customerId: string,
    tenantId: string,
    variantId: string,
    quantity: number,
  ) {
    return {
      cartId,
      customerId,
      tenantId,
      shippingAddress: address,
      billingAddress: address,
      quoteFingerprint: cartQuoteFingerprint({
        cartId,
        tenantId,
        items: [{ id: 'quoted-line', variantId, quantity, unitPrice: '100.00' }],
      }),
    };
  }

  it('creates backed reservations with order items in one conversion', async () => {
    const fixture = await seedInventoryCart({ stock: 5, quantity: 2 });

    const order = await repository.createOrderFromCart(
      checkoutData(fixture.cartId, fixture.customerId, fixture.tenantId, fixture.variantId, 2),
    );

    expect(order.items).toHaveLength(1);
    const item = order.items[0];
    expect(item?.inventoryReservationId).toBeTruthy();

    const inventory = await prisma.inventoryItem.findFirstOrThrow({
      where: { tenantId: fixture.tenantId, catalogVariantId: fixture.variantId },
    });
    expect(inventory.reservedQuantity).toBe(2);

    const reservation = await prisma.inventoryReservation.findUniqueOrThrow({
      where: { id: item?.inventoryReservationId ?? '' },
    });
    expect(reservation.status).toBe('active');
    expect(reservation.quantity).toBe(2);
    expect(reservation.referenceId).toBe(item?.id);

    const movement = await prisma.stockMovement.findFirstOrThrow({
      where: { referenceId: item?.id, movementType: 'reservation' },
    });
    expect(movement.quantity).toBe(2);
  });

  it('rolls back the complete conversion when sellable stock is insufficient', async () => {
    const fixture = await seedInventoryCart({ stock: 1, quantity: 2 });

    await expect(
      repository.createOrderFromCart(
        checkoutData(fixture.cartId, fixture.customerId, fixture.tenantId, fixture.variantId, 2),
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(await prisma.order.count()).toBe(0);
    expect(await prisma.orderItem.count()).toBe(0);
    expect(await prisma.inventoryReservation.count()).toBe(0);
    expect(await prisma.stockMovement.count()).toBe(0);

    const cart = await prisma.cart.findUniqueOrThrow({ where: { id: fixture.cartId } });
    expect(cart.status).toBe('active');
    const inventory = await prisma.inventoryItem.findFirstOrThrow({
      where: { tenantId: fixture.tenantId, catalogVariantId: fixture.variantId },
    });
    expect(inventory.reservedQuantity).toBe(0);
  });

  it('allows exactly one conversion when concurrent carts compete for stock', async () => {
    const tenantId = ulid();
    const variantId = ulid();
    const first = await seedInventoryCart({ stock: 3, quantity: 2, tenantId, variantId });
    const secondCustomerId = ulid();
    const secondCartId = ulid();
    await prisma.cart.create({
      data: {
        id: secondCartId,
        customerId: secondCustomerId,
        tenantId,
        status: 'active',
        currency: 'ETB',
        subtotalAmount: '200.00',
        totalItems: 2,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await prisma.cartItem.create({
      data: {
        id: ulid(),
        cartId: secondCartId,
        customerId: secondCustomerId,
        tenantId,
        catalogVariantId: variantId,
        quantity: 2,
        observedUnitPrice: '100.00',
        lineTotal: '200.00',
        productName: 'Brake pads',
        variantName: 'Standard',
        priceCapturedAt: new Date(),
      },
    });

    const results = await Promise.allSettled([
      repository.createOrderFromCart(
        checkoutData(first.cartId, first.customerId, tenantId, variantId, 2),
      ),
      repository.createOrderFromCart(
        checkoutData(secondCartId, secondCustomerId, tenantId, variantId, 2),
      ),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(await prisma.order.count()).toBe(1);
    const inventory = await prisma.inventoryItem.findFirstOrThrow({
      where: { tenantId, catalogVariantId: variantId },
    });
    expect(inventory.reservedQuantity).toBe(2);
  });

  it('releases active reservations atomically when the order is cancelled', async () => {
    const fixture = await seedInventoryCart({ stock: 5, quantity: 2 });
    const order = await repository.createOrderFromCart(
      checkoutData(fixture.cartId, fixture.customerId, fixture.tenantId, fixture.variantId, 2),
    );

    const cancelled = await repository.cancelOrderAndReleaseReservations({
      orderId: order.id,
      tenantId: fixture.tenantId,
      customerId: fixture.customerId,
      newStatus: 'cancelled',
      changedBy: fixture.customerId,
      actorType: 'user',
      reason: 'Customer changed mind',
    });

    expect(cancelled.status).toBe('cancelled');
    const inventory = await prisma.inventoryItem.findFirstOrThrow({
      where: { tenantId: fixture.tenantId, catalogVariantId: fixture.variantId },
    });
    expect(inventory.reservedQuantity).toBe(0);

    const reservation = await prisma.inventoryReservation.findUniqueOrThrow({
      where: { id: order.items[0]?.inventoryReservationId ?? '' },
    });
    expect(reservation.status).toBe('released');
    expect(reservation.releasedAt).not.toBeNull();

    const movement = await prisma.stockMovement.findFirstOrThrow({
      where: { referenceId: order.items[0]?.id, movementType: 'release' },
    });
    expect(movement.quantity).toBe(2);
  });
});
