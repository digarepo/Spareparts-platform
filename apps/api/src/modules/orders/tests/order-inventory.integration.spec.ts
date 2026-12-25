import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { ConflictException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { OrderRepository } from '../repositories/order.repository';
import { createPrivilegedOrderRepository } from './order-event-test-support';
import { OrderService } from '../services/order.service';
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
    repository = createPrivilegedOrderRepository(prisma);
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

  async function checkoutData(cartId: string, customerId: string, tenantId: string) {
    // The fingerprint is computed from the same persisted cart rows the
    // conversion will read, so the confirmation always agrees with the quote.
    const items = await prisma.cartItem.findMany({ where: { cartId } });
    return {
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
    };
  }

  it('creates backed reservations with order items in one conversion', async () => {
    const fixture = await seedInventoryCart({ stock: 5, quantity: 2 });

    const order = await repository.createOrderFromCart(
      await checkoutData(fixture.cartId, fixture.customerId, fixture.tenantId),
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

  it('stores total_items as total ordered units rather than order line count', async () => {
    const tenantId = ulid();
    const customerId = ulid();
    const cartId = ulid();
    const firstVariantId = ulid();
    const secondVariantId = ulid();
    await prisma.tenant.create({ data: { id: tenantId, name: 'Inventory Tenant' } });
    for (const variantId of [firstVariantId, secondVariantId]) {
      await prisma.inventoryItem.create({
        data: {
          id: ulid(),
          tenantId,
          catalogVariantId: variantId,
          onHandQuantity: 10,
          reservedQuantity: 0,
          allocatedQuantity: 0,
          isActive: true,
          isSellable: true,
        },
      });
    }
    await prisma.cart.create({
      data: {
        id: cartId,
        customerId,
        tenantId,
        status: 'active',
        currency: 'ETB',
        subtotalAmount: '500.00',
        totalItems: 5,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    for (const [variantId, quantity] of [
      [firstVariantId, 2],
      [secondVariantId, 3],
    ] as const) {
      await prisma.cartItem.create({
        data: {
          id: ulid(),
          cartId,
          customerId,
          tenantId,
          catalogVariantId: variantId,
          quantity,
          observedUnitPrice: '100.00',
          lineTotal: (100 * quantity).toFixed(2),
          productName: 'Brake pads',
          variantName: 'Standard',
          priceCapturedAt: new Date(),
        },
      });
    }

    const order = await repository.createOrderFromCart(
      await checkoutData(cartId, customerId, tenantId),
    );

    expect(order.items).toHaveLength(2);
    expect(order.totalItems).toBe(5);
    const persisted = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(persisted.totalItems).toBe(5);
  });

  it('preserves authoritative item truth in mutation response projections', async () => {
    const fixture = await seedInventoryCart({ stock: 5, quantity: 2 });
    const order = await repository.createOrderFromCart(
      await checkoutData(fixture.cartId, fixture.customerId, fixture.tenantId),
    );
    const service = new OrderService(
      repository,
      {} as ConstructorParameters<typeof OrderService>[1],
      {} as ConstructorParameters<typeof OrderService>[2],
      {} as ConstructorParameters<typeof OrderService>[3],
      {} as ConstructorParameters<typeof OrderService>[4],
    );

    const confirmed = await service.updateOrderStatus(
      order.id,
      'confirmed',
      fixture.tenantId,
      fixture.customerId,
      'integration-test',
    );
    expect(confirmed.items).toHaveLength(1);
    expect(confirmed.totalItems).toBe(2);
    expect(confirmed.lineCount).toBe(1);

    const shipped = await service.updateShippingInfo(
      order.id,
      { provider: 'Integration Carrier', trackingNumber: 'TRACK-1' },
      fixture.tenantId,
      fixture.customerId,
    );
    expect(shipped.items).toHaveLength(1);
    expect(shipped.totalItems).toBe(2);
    expect(shipped.lineCount).toBe(1);

    const cancelled = await service.cancelOrder(
      order.id,
      fixture.tenantId,
      fixture.customerId,
      'customer requested cancellation',
      'integration-test',
    );
    expect(cancelled.items).toHaveLength(1);
    expect(cancelled.items[0]?.quantity).toBe(2);
    expect(cancelled.totalItems).toBe(2);
    expect(cancelled.lineCount).toBe(1);
  });

  it('returns fresh status metadata from the guarded status update response', async () => {
    const fixture = await seedInventoryCart({ stock: 3, quantity: 1 });
    const order = await repository.createOrderFromCart(
      await checkoutData(fixture.cartId, fixture.customerId, fixture.tenantId),
    );

    const updated = await repository.updateOrderStatus({
      orderId: order.id,
      tenantId: fixture.tenantId,
      newStatus: 'confirmed',
      changedBy: fixture.customerId,
      actorType: 'user',
      reason: 'metadata regression coverage',
    });

    expect((updated.metadata as Record<string, any>).lastStatusUpdate).toMatchObject({
      previousStatus: 'pending',
      newStatus: 'confirmed',
      changedBy: fixture.customerId,
      reason: 'metadata regression coverage',
    });
    const persisted = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect((persisted.metadata as Record<string, any>).lastStatusUpdate).toMatchObject({
      previousStatus: 'pending',
      newStatus: 'confirmed',
    });
  });

  it('rolls back the complete conversion when sellable stock is insufficient', async () => {
    const fixture = await seedInventoryCart({ stock: 1, quantity: 2 });

    await expect(
      repository.createOrderFromCart(
        await checkoutData(fixture.cartId, fixture.customerId, fixture.tenantId),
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
      repository.createOrderFromCart(await checkoutData(first.cartId, first.customerId, tenantId)),
      repository.createOrderFromCart(await checkoutData(secondCartId, secondCustomerId, tenantId)),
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
      await checkoutData(fixture.cartId, fixture.customerId, fixture.tenantId),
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

  it('persists totalItems as the sum of line quantities', async () => {
    const fixture = await seedInventoryCart({ stock: 5, quantity: 3 });

    const order = await repository.createOrderFromCart(
      await checkoutData(fixture.cartId, fixture.customerId, fixture.tenantId),
    );

    expect(order.totalItems).toBe(3);
    const persisted = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(persisted.totalItems).toBe(3);
  });

  it('never charges VAT twice under inclusive pricing', async () => {
    // DIGA acceptance decomposition: 1250 unit price must total 1300.00
    // (subtotal 1250 + 50 delivery), not 1463.04.
    const fixture = await seedInventoryCart({ stock: 5, quantity: 1 });
    await prisma.cartItem.updateMany({
      where: { cartId: fixture.cartId },
      data: { observedUnitPrice: '1250.00', lineTotal: '1250.00' },
    });

    const order = await repository.createOrderFromCart(
      await checkoutData(fixture.cartId, fixture.customerId, fixture.tenantId),
    );

    expect(order.subtotalAmount).toBe('1250.00');
    expect(order.taxAmount).toBe('163.04');
    expect(order.shippingAmount).toBe('50.00');
    expect(order.totalAmount).toBe('1300.00');
  });

  it('adds VAT on top only under exclusive pricing', async () => {
    const fixture = await seedInventoryCart({ stock: 5, quantity: 1 });
    await prisma.cartItem.updateMany({
      where: { cartId: fixture.cartId },
      data: { observedUnitPrice: '1250.00', lineTotal: '1250.00' },
    });

    const previousTreatment = process.env.CHECKOUT_PRICE_TAX_TREATMENT;
    process.env.CHECKOUT_PRICE_TAX_TREATMENT = 'exclusive';
    let order;
    try {
      order = await repository.createOrderFromCart(
        await checkoutData(fixture.cartId, fixture.customerId, fixture.tenantId),
      );
    } finally {
      if (previousTreatment === undefined) {
        delete process.env.CHECKOUT_PRICE_TAX_TREATMENT;
      } else {
        process.env.CHECKOUT_PRICE_TAX_TREATMENT = previousTreatment;
      }
    }

    expect(order.subtotalAmount).toBe('1250.00');
    expect(order.taxAmount).toBe('187.50');
    expect(order.totalAmount).toBe('1487.50');
  });

  it('writes an expiry on checkout reservations', async () => {
    const fixture = await seedInventoryCart({ stock: 5, quantity: 1 });

    const order = await repository.createOrderFromCart(
      await checkoutData(fixture.cartId, fixture.customerId, fixture.tenantId),
    );

    const reservation = await prisma.inventoryReservation.findUniqueOrThrow({
      where: { id: order.items[0]?.inventoryReservationId ?? '' },
    });
    expect(reservation.expiresAt).not.toBeNull();
    expect((reservation.expiresAt ?? new Date(0)).getTime()).toBeGreaterThan(
      Date.now() + 23 * 60 * 60 * 1000,
    );
  });

  it('refuses cancellation when the requireStatus guard no longer matches', async () => {
    const fixture = await seedInventoryCart({ stock: 5, quantity: 2 });
    const order = await repository.createOrderFromCart(
      await checkoutData(fixture.cartId, fixture.customerId, fixture.tenantId),
    );
    // Simulate a confirmed order: the sweep-style requireStatus guard must
    // skip cancellation and release nothing.
    await prisma.order.update({ where: { id: order.id }, data: { status: 'confirmed' } });

    await expect(
      repository.cancelOrderAndReleaseReservations({
        orderId: order.id,
        tenantId: fixture.tenantId,
        customerId: fixture.customerId,
        newStatus: 'cancelled',
        changedBy: 'order-reservation-expiry-scheduler',
        actorType: 'system',
        reason: 'Checkout reservation expired before merchant confirmation',
        requireStatus: 'pending',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    const persisted = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(persisted.status).toBe('confirmed');
    const inventory = await prisma.inventoryItem.findFirstOrThrow({
      where: { tenantId: fixture.tenantId, catalogVariantId: fixture.variantId },
    });
    expect(inventory.reservedQuantity).toBe(2);
    const reservation = await prisma.inventoryReservation.findUniqueOrThrow({
      where: { id: order.items[0]?.inventoryReservationId ?? '' },
    });
    expect(reservation.status).toBe('active');
  });
});
