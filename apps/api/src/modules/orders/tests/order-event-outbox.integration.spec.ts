import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ConflictException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuthContextManager } from '../../../prisma/auth-context.extension';
import { OrderRepository } from '../repositories/order.repository';
import { cartQuoteFingerprint } from '../services/order-totals';

const TEST_DB_PATH = new URL(
  process.env.TEST_DATABASE_URL ||
    'postgresql://test_spareparts:test_spareparts@localhost:5434/test_spareparts',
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

describe('order event outbox integration', () => {
  let prisma: PrismaClient;
  let repository: OrderRepository;

  beforeAll(async () => {
    if (!ADMIN_DATABASE_URL) throw new Error('SEED_DATABASE_URL is required');
    prisma = createPrismaClient(ADMIN_DATABASE_URL);
    await prisma.$connect();
    repository = new OrderRepository({
      db: prisma,
      // Privileged fixture setup still declares an explicit internal actor;
      // restricted customer/tenant write paths are covered separately below.
      getAuthContext: () =>
        AuthContextManager.getContext() ?? {
          accountId: 'order-event-outbox-test-system',
          identityId: 'order-event-outbox-test-system',
          scope: 'system',
          isInternalSystem: true as const,
          systemType: 'cron' as const,
          reason: 'order event outbox fixture control',
        },
    } as unknown as ConstructorParameters<typeof OrderRepository>[0]);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function seedInventoryCart(options: { stock: number; quantity: number }) {
    const tenantId = ulid();
    const customerId = ulid();
    const variantId = ulid();
    const cartId = ulid();
    await prisma.tenant.create({ data: { id: tenantId, name: 'Order Events Tenant' } });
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
    const items = await prisma.cartItem.findMany({ where: { cartId } });
    return {
      tenantId,
      customerId,
      cartId,
      command: {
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
      },
    };
  }

  it('writes exactly one minimal order_created event in the order transaction', async () => {
    const fixture = await seedInventoryCart({ stock: 3, quantity: 1 });

    const order = await repository.createOrderFromCart(fixture.command);

    const events = await prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT * FROM order_events
      WHERE aggregate_id = ${order.id}
    `;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      tenant_id: fixture.tenantId,
      aggregate_type: 'order',
      aggregate_id: order.id,
      aggregate_version: 1,
      event_type: 'order_created',
      schema_version: 1,
    });
    expect(events[0]?.payload).toEqual({ previousStatus: null, newStatus: 'pending' });
    expect(events[0]?.transition_id).toBeTruthy();
  });

  it('rolls back the outbox row when checkout inventory conversion fails', async () => {
    const fixture = await seedInventoryCart({ stock: 0, quantity: 1 });

    await expect(repository.createOrderFromCart(fixture.command)).rejects.toBeInstanceOf(
      ConflictException,
    );

    const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*)::bigint AS count
      FROM order_events
      WHERE tenant_id = ${fixture.tenantId}
    `;
    expect(Number(rows[0]?.count ?? 0)).toBe(0);
    expect(await prisma.order.count({ where: { tenantId: fixture.tenantId } })).toBe(0);
  });

  it('writes a versioned status event in the tenant transition transaction', async () => {
    const fixture = await seedInventoryCart({ stock: 3, quantity: 1 });
    const order = await repository.createOrderFromCart(fixture.command);

    const result = await repository.transitionTenantOrder({
      orderId: order.id,
      tenantId: fixture.tenantId,
      targetStatus: 'confirmed',
      changedBy: ulid(),
      reason: 'merchant accepted in test',
      correlationId: ulid(),
    });

    expect(result.previousStatus).toBe('pending');
    const events = await prisma.$queryRaw<Array<Record<string, unknown>>>`
      SELECT * FROM order_events
      WHERE aggregate_id = ${order.id}
      ORDER BY aggregate_version ASC
    `;
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
      aggregate_version: 2,
      event_type: 'order_status_changed',
      schema_version: 1,
      transition_id: result.statusHistoryId,
    });
    expect(events[1]?.payload).toEqual({ previousStatus: 'pending', newStatus: 'confirmed' });
  });

  it('writes order_created under the restricted customer actor context used by real checkout', async () => {
    const fixture = await seedInventoryCart({ stock: 3, quantity: 1 });
    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL =
      process.env.TEST_DATABASE_URL ||
      'postgresql://test_spareparts:test_spareparts@localhost:5434/test_spareparts';
    const prismaService = new PrismaService();
    await prismaService.onModuleInit();
    process.env.DATABASE_URL = originalDatabaseUrl;

    try {
      const contextualRepository = new OrderRepository(prismaService);
      const order = await AuthContextManager.withContext(
        {
          accountId: fixture.customerId,
          identityId: fixture.customerId,
          scope: 'customer',
        },
        async () => contextualRepository.createOrderFromCart(fixture.command),
      );

      const events = await prisma.orderEvent.findMany({ where: { aggregateId: order.id } });
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ eventType: 'order_created', aggregateVersion: 1 });
    } finally {
      await prismaService.onModuleDestroy();
    }
  });

  it('allows exactly one event-producing transition when concurrent confirmations compete', async () => {
    const fixture = await seedInventoryCart({ stock: 3, quantity: 1 });
    const order = await repository.createOrderFromCart(fixture.command);
    const command = {
      orderId: order.id,
      tenantId: fixture.tenantId,
      targetStatus: 'confirmed' as const,
      changedBy: ulid(),
      reason: 'concurrent merchant acceptance test',
      correlationId: ulid(),
    };

    const results = await Promise.allSettled([
      repository.transitionTenantOrder(command),
      repository.transitionTenantOrder({ ...command, correlationId: ulid() }),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    const persisted = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(persisted).toMatchObject({ status: 'confirmed', version: 2 });
    expect(
      await prisma.orderStatusHistory.count({
        where: { orderId: order.id, previousStatus: 'pending', newStatus: 'confirmed' },
      }),
    ).toBe(1);
    expect(
      await prisma.orderEvent.count({
        where: {
          aggregateId: order.id,
          aggregateVersion: 2,
          eventType: 'order_status_changed',
        },
      }),
    ).toBe(1);
  });

  it('writes a versioned cancellation event in the reservation-release transaction', async () => {
    const fixture = await seedInventoryCart({ stock: 3, quantity: 1 });
    const order = await repository.createOrderFromCart(fixture.command);

    await repository.cancelOrderAndReleaseReservations({
      orderId: order.id,
      tenantId: fixture.tenantId,
      customerId: fixture.customerId,
      newStatus: 'cancelled',
      changedBy: fixture.customerId,
      actorType: 'user',
      reason: 'customer cancelled in outbox test',
    });

    const events = await prisma.orderEvent.findMany({
      where: { aggregateId: order.id },
      orderBy: { aggregateVersion: 'asc' },
    });
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
      aggregateVersion: 2,
      eventType: 'order_status_changed',
      payload: { previousStatus: 'pending', newStatus: 'cancelled' },
    });
    const history = await prisma.orderStatusHistory.findFirstOrThrow({
      where: { orderId: order.id, newStatus: 'cancelled' },
    });
    expect(events[1]?.transitionId).toBe(history.id);
  });

  it('writes a tenant transition under the restricted tenant actor context used by merchant operations', async () => {
    const fixture = await seedInventoryCart({ stock: 3, quantity: 1 });
    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL =
      process.env.TEST_DATABASE_URL ||
      'postgresql://test_spareparts:test_spareparts@localhost:5434/test_spareparts';
    const prismaService = new PrismaService();
    await prismaService.onModuleInit();
    process.env.DATABASE_URL = originalDatabaseUrl;

    try {
      const contextualRepository = new OrderRepository(prismaService);
      const actorAccountId = ulid();
      const order = await AuthContextManager.withContext(
        { accountId: fixture.customerId, identityId: fixture.customerId, scope: 'customer' },
        async () => contextualRepository.createOrderFromCart(fixture.command),
      );
      const result = await AuthContextManager.withContext(
        {
          accountId: actorAccountId,
          identityId: actorAccountId,
          scope: 'tenant',
          tenantId: fixture.tenantId,
        },
        async () =>
          contextualRepository.transitionTenantOrder({
            orderId: order.id,
            tenantId: fixture.tenantId,
            targetStatus: 'confirmed',
            changedBy: actorAccountId,
            reason: 'merchant accepted in restricted tenant context',
            correlationId: ulid(),
          }),
      );

      const events = await prisma.orderEvent.findMany({
        where: { aggregateId: order.id },
        orderBy: { aggregateVersion: 'asc' },
      });
      expect(events).toHaveLength(2);
      expect(events[1]).toMatchObject({
        aggregateVersion: 2,
        eventType: 'order_status_changed',
        transitionId: result.statusHistoryId,
        payload: { previousStatus: 'pending', newStatus: 'confirmed' },
      });
    } finally {
      await prismaService.onModuleDestroy();
    }
  });
});
