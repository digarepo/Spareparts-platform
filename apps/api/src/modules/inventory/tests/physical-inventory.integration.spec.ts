import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { ConflictException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import type { RequestContext } from '@spareparts/contracts';
import { ulid } from 'ulid';

import {
  AuthContextManager,
  withAuthContext,
  type AuthContext,
} from '../../../prisma/auth-context.extension';
import { PrismaService } from '../../../prisma/prisma.service';
import { OrderRepository } from '../../orders/repositories/order.repository';
import { cartQuoteFingerprint } from '../../orders/services/order-totals';
import { InventoryRepository } from '../repositories/inventory.repository';
import { PhysicalInventoryRepository } from '../repositories/physical-inventory.repository';
import { PhysicalInventoryService } from '../services/commands/physical-inventory.service';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://test_spareparts:test_spareparts@localhost:5434/test_spareparts';
const ADMIN_DATABASE_URL = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL;

function tenantRequestContext(tenantId: string, actorAccountId: string): RequestContext {
  return {
    correlationId: ulid(),
    tenantId,
    actor: {
      kind: 'tenant',
      scope: 'tenant',
      userId: actorAccountId,
      tenantId,
    },
  };
}

function tenantAuthContext(tenantId: string, actorAccountId: string): AuthContext {
  return {
    accountId: actorAccountId,
    identityId: actorAccountId,
    scope: 'tenant',
    tenantId,
  };
}

function customerAuthContext(customerAccountId: string): AuthContext {
  return {
    accountId: customerAccountId,
    identityId: customerAccountId,
    scope: 'customer',
  };
}

describe('Physical inventory integration', () => {
  let privileged: PrismaClient;
  let restrictedBase: PrismaClient;
  let restricted: PrismaService['db'];
  let service: PhysicalInventoryService;
  let inventoryRepository: InventoryRepository;
  let orderRepository: OrderRepository;
  let orderPrismaService: PrismaService;

  beforeAll(async () => {
    if (!ADMIN_DATABASE_URL) {
      throw new Error('DATABASE_URL or SEED_DATABASE_URL is required for privileged fixtures');
    }
    privileged = createPrismaClient(ADMIN_DATABASE_URL);
    restrictedBase = createPrismaClient(TEST_DATABASE_URL);
    await privileged.$connect();
    await restrictedBase.$connect();

    restricted = withAuthContext(restrictedBase) as unknown as PrismaService['db'];
    const prismaService = { db: restricted } as PrismaService;
    inventoryRepository = new InventoryRepository(prismaService);
    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    orderPrismaService = new PrismaService();
    await orderPrismaService.onModuleInit();
    process.env.DATABASE_URL = originalDatabaseUrl;
    orderRepository = new OrderRepository(orderPrismaService);
    service = new PhysicalInventoryService(new PhysicalInventoryRepository(prismaService));
  });

  afterAll(async () => {
    await orderPrismaService?.onModuleDestroy();
    await privileged?.$disconnect();
    await restrictedBase?.$disconnect();
  });

  async function asTenant<T>(
    tenantId: string,
    actorAccountId: string,
    operation: (context: RequestContext) => Promise<T>,
  ): Promise<T> {
    return AuthContextManager.withContext(tenantAuthContext(tenantId, actorAccountId), () =>
      operation(tenantRequestContext(tenantId, actorAccountId)),
    );
  }

  async function asTenantDatabase<T>(
    tenantId: string,
    actorAccountId: string,
    operation: (db: PrismaService['db']) => Promise<T>,
  ): Promise<T> {
    return AuthContextManager.withContext(tenantAuthContext(tenantId, actorAccountId), () =>
      operation(restricted),
    );
  }

  async function ensureProductStatuses() {
    for (const status of [
      { code: 'draft', label: 'Draft', isPublic: false, isOrderable: false, sortOrder: 1 },
      { code: 'published', label: 'Published', isPublic: true, isOrderable: true, sortOrder: 2 },
      { code: 'inactive', label: 'Inactive', isPublic: false, isOrderable: false, sortOrder: 3 },
    ]) {
      await privileged.productStatus.upsert({
        where: { code: status.code },
        create: status,
        update: status,
      });
    }
  }

  async function seedInventory(options: {
    onHand: number;
    reserved?: number;
    allocated?: number;
    tenantId?: string;
  }) {
    await ensureProductStatuses();
    const tenantId = options.tenantId ?? ulid();
    const actorAccountId = ulid();
    const productId = ulid();
    const variantId = ulid();
    const inventoryId = ulid();

    await privileged.tenant.upsert({
      where: { id: tenantId },
      create: { id: tenantId, name: `Physical Inventory Tenant ${tenantId.slice(-6)}` },
      update: {},
    });
    await privileged.product.create({
      data: {
        id: productId,
        tenantId,
        status: 'published',
        slug: `physical-${productId.slice(-8).toLowerCase()}`,
        name: 'Physical Sale Fixture Part',
        description: 'Physical inventory integration fixture',
        publishedAt: new Date(),
      },
    });
    await privileged.variant.create({
      data: {
        id: variantId,
        productId,
        tenantId,
        sku: `PHYS-${variantId.slice(-8)}`,
        name: 'Counter unit',
        attributes: { price: 100, stock: options.onHand },
      },
    });
    await privileged.inventoryItem.create({
      data: {
        id: inventoryId,
        tenantId,
        catalogVariantId: variantId,
        onHandQuantity: options.onHand,
        reservedQuantity: options.reserved ?? 0,
        allocatedQuantity: options.allocated ?? 0,
        isActive: true,
        isSellable: true,
      },
    });

    return { tenantId, actorAccountId, productId, variantId, inventoryId };
  }

  async function inventoryState(tenantId: string, variantId: string) {
    return privileged.inventoryItem.findFirstOrThrow({
      where: { tenantId, catalogVariantId: variantId },
    });
  }

  async function seedAdditionalInventory(
    fixture: { tenantId: string },
    options: { onHand: number },
  ) {
    await ensureProductStatuses();
    const productId = ulid();
    const variantId = ulid();
    const inventoryId = ulid();
    await privileged.product.create({
      data: {
        id: productId,
        tenantId: fixture.tenantId,
        status: 'published',
        slug: `physical-extra-${productId.slice(-8).toLowerCase()}`,
        name: 'Physical Guard Fixture Part',
        description: 'Physical inventory database guard fixture',
        publishedAt: new Date(),
      },
    });
    await privileged.variant.create({
      data: {
        id: variantId,
        productId,
        tenantId: fixture.tenantId,
        sku: `PHYSG-${variantId.slice(-8)}`,
        name: 'Guard counter unit',
        attributes: { price: 100, stock: options.onHand },
      },
    });
    await privileged.inventoryItem.create({
      data: {
        id: inventoryId,
        tenantId: fixture.tenantId,
        catalogVariantId: variantId,
        onHandQuantity: options.onHand,
        reservedQuantity: 0,
        allocatedQuantity: 0,
        isActive: true,
        isSellable: true,
      },
    });
    return { productId, variantId, inventoryId };
  }

  async function seedOnlineCart(fixture: { tenantId: string; variantId: string }): Promise<{
    cartId: string;
    customerId: string;
    checkout: Parameters<OrderRepository['createOrderFromCart']>[0];
  }> {
    const customerId = ulid();
    const cartId = ulid();
    const address = {
      fullName: 'Physical Race Buyer',
      phoneNumber: '+251911234567',
      region: 'Addis Ababa',
      city: 'Addis Ababa',
      subCity: 'Bole',
      woreda: '03',
      streetAddress: 'Race test street',
    };
    await privileged.cart.create({
      data: {
        id: cartId,
        customerId,
        tenantId: fixture.tenantId,
        status: 'active',
        currency: 'ETB',
        subtotalAmount: '100.00',
        totalItems: 1,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const cartItemId = ulid();
    await privileged.cartItem.create({
      data: {
        id: cartItemId,
        cartId,
        customerId,
        tenantId: fixture.tenantId,
        catalogVariantId: fixture.variantId,
        quantity: 1,
        observedUnitPrice: '100.00',
        lineTotal: '100.00',
        productName: 'Physical Sale Fixture Part',
        variantName: 'Counter unit',
        priceCapturedAt: new Date(),
      },
    });
    return {
      cartId,
      customerId,
      checkout: {
        cartId,
        customerId,
        tenantId: fixture.tenantId,
        shippingAddress: address,
        billingAddress: address,
        quoteFingerprint: cartQuoteFingerprint({
          cartId,
          tenantId: fixture.tenantId,
          items: [
            {
              id: cartItemId,
              variantId: fixture.variantId,
              quantity: 1,
              unitPrice: '100.00',
            },
          ],
        }),
      },
    };
  }

  it('records the blueprint sale and reverses it exactly once through linked movements', async () => {
    const fixture = await seedInventory({ onHand: 15, reserved: 1, allocated: 0 });
    const saleOperationId = ulid();

    const sale = await asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
      service.recordPhysicalSale(
        {
          catalogVariantId: fixture.variantId,
          operationId: saleOperationId,
          quantity: 2,
          channel: 'walk_in',
          reference: 'COUNTER-1001',
        },
        context,
      ),
    );

    expect(sale.duplicate).toBe(false);
    expect(sale.quantities).toEqual({ onHand: 13, reserved: 1, allocated: 0, available: 12 });
    expect(sale.sale.status).toBe('completed');
    expect(sale.sale.operationId).toBe(saleOperationId);
    expect(sale.sale.staffAccountId).toBe(fixture.actorAccountId);

    const saleMovement = await privileged.stockMovement.findUniqueOrThrow({
      where: { id: sale.sale.id },
    });
    expect(saleMovement.movementType).toBe('decrease');
    expect(saleMovement.reasonCode).toBe('physical_sale');
    expect(saleMovement.quantity).toBe(2);
    expect(saleMovement.operationId).toBe(saleOperationId);
    expect(saleMovement.channel).toBe('walk_in');
    expect(saleMovement.catalogVariantId).toBe(fixture.variantId);
    expect(saleMovement.initiatedBy).toBe(fixture.actorAccountId);

    const reversalOperationId = ulid();
    const reversal = await asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
      service.reversePhysicalSale(
        sale.sale.id,
        {
          operationId: reversalOperationId,
          reason: 'Counter entry error corrected immediately',
        },
        context,
      ),
    );

    expect(reversal.duplicate).toBe(false);
    expect(reversal.quantities).toEqual({ onHand: 15, reserved: 1, allocated: 0, available: 14 });
    expect(reversal.sale.status).toBe('reversed');
    expect(reversal.sale.reversal?.operationId).toBe(reversalOperationId);
    expect(reversal.sale.reversal?.movementId).not.toBe(sale.sale.id);

    const reversalMovement = await privileged.stockMovement.findUniqueOrThrow({
      where: { id: reversal.sale.reversal!.movementId },
    });
    expect(reversalMovement.movementType).toBe('increase');
    expect(reversalMovement.reasonCode).toBe('physical_sale_reversal');
    expect(reversalMovement.reversalOfMovementId).toBe(sale.sale.id);
    expect(reversalMovement.operationId).toBe(reversalOperationId);

    await expect(
      privileged.stockMovement.update({
        where: { id: sale.sale.id },
        data: { quantity: 1 },
      }),
    ).rejects.toThrow();
    await expect(
      privileged.stockMovement.delete({
        where: { id: sale.sale.id },
      }),
    ).rejects.toThrow();

    const physicalMovements = await privileged.stockMovement.findMany({
      where: {
        tenantId: fixture.tenantId,
        inventoryId: fixture.inventoryId,
        reasonCode: { in: ['physical_sale', 'physical_sale_reversal'] },
      },
    });
    expect(physicalMovements).toHaveLength(2);

    const inventory = await inventoryState(fixture.tenantId, fixture.variantId);
    expect(inventory.onHandQuantity).toBe(15);
    expect(inventory.reservedQuantity).toBe(1);
    expect(inventory.allocatedQuantity).toBe(0);
    await expect(privileged.order.count({ where: { tenantId: fixture.tenantId } })).resolves.toBe(
      0,
    );
    await expect(privileged.payment.count({ where: { tenantId: fixture.tenantId } })).resolves.toBe(
      0,
    );
  });

  it('rejects a mismatched tenant actor before any physical inventory mutation', async () => {
    const fixture = await seedInventory({ onHand: 5 });

    await asTenant(fixture.tenantId, fixture.actorAccountId, async (context) => {
      await expect(
        service.recordPhysicalSale(
          {
            catalogVariantId: fixture.variantId,
            operationId: ulid(),
            quantity: 1,
            channel: 'walk_in',
          },
          { ...context, tenantId: ulid() },
        ),
      ).rejects.toThrow('Tenant actor and execution context do not match');
    });

    await expect(
      privileged.stockMovement.count({ where: { tenantId: fixture.tenantId } }),
    ).resolves.toBe(0);
  });

  it('hides physical movement evidence from customer actors and rejects customer insertion', async () => {
    const fixture = await seedInventory({ onHand: 5 });
    const cart = await seedOnlineCart(fixture);
    await AuthContextManager.withContext(customerAuthContext(cart.customerId), () =>
      orderRepository.createOrderFromCart(cart.checkout),
    );
    const sale = await asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
      service.recordPhysicalSale(
        {
          catalogVariantId: fixture.variantId,
          operationId: ulid(),
          quantity: 1,
          channel: 'walk_in',
        },
        context,
      ),
    );

    await AuthContextManager.withContext(customerAuthContext(cart.customerId), async () => {
      const customerVisibleMovements = await restricted.stockMovement.findMany({
        where: { inventoryId: fixture.inventoryId },
      });
      expect(customerVisibleMovements).toHaveLength(1);
      expect(customerVisibleMovements[0]!.reasonCode).not.toBe('physical_sale');
      expect(customerVisibleMovements[0]!.reasonCode).not.toBe('physical_sale_reversal');

      await expect(
        restricted.stockMovement.create({
          data: {
            id: ulid(),
            tenantId: fixture.tenantId,
            inventoryId: fixture.inventoryId,
            catalogVariantId: fixture.variantId,
            movementType: 'decrease',
            quantity: 1,
            reason: 'Forged customer physical sale',
            reasonCode: 'physical_sale',
            operationId: ulid(),
            requestFingerprint: 'forged-fingerprint',
            channel: 'walk_in',
            initiatedBy: cart.customerId,
          },
        }),
      ).rejects.toThrow();
    });

    const persistedMovements = await privileged.stockMovement.findMany({
      where: { inventoryId: fixture.inventoryId },
    });
    expect(persistedMovements).toHaveLength(2);
    expect(persistedMovements.map((movement) => movement.id)).toContain(sale.sale.id);
  });

  it('replays the same sale operation exactly once and rejects conflicting reuse', async () => {
    const fixture = await seedInventory({ onHand: 6 });
    const operationId = ulid();
    const input = {
      catalogVariantId: fixture.variantId,
      operationId,
      quantity: 2,
      channel: 'walk_in' as const,
      reference: 'COUNTER-2001',
    };

    const first = await asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
      service.recordPhysicalSale(input, context),
    );
    const replay = await asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
      service.recordPhysicalSale(input, context),
    );

    expect(first.duplicate).toBe(false);
    expect(replay.duplicate).toBe(true);
    expect(replay.sale.id).toBe(first.sale.id);
    expect(replay.quantities).toEqual({ onHand: 4, reserved: 0, allocated: 0, available: 4 });

    await expect(
      asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
        service.recordPhysicalSale({ ...input, quantity: 3 }, context),
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const movements = await privileged.stockMovement.findMany({
      where: { tenantId: fixture.tenantId, inventoryId: fixture.inventoryId },
    });
    expect(movements).toHaveLength(1);
    const inventory = await inventoryState(fixture.tenantId, fixture.variantId);
    expect(inventory.onHandQuantity).toBe(4);
  });

  it('converges concurrent identical retry submissions to one sale effect', async () => {
    const fixture = await seedInventory({ onHand: 6 });
    const input = {
      catalogVariantId: fixture.variantId,
      operationId: ulid(),
      quantity: 2,
      channel: 'walk_in' as const,
      reference: 'COUNTER-CONCURRENT-1',
    };

    const attempts = await Promise.allSettled(
      Array.from({ length: 2 }, () =>
        asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
          service.recordPhysicalSale(input, context),
        ),
      ),
    );

    expect(attempts.map((attempt) => attempt.status)).toEqual(['fulfilled', 'fulfilled']);
    const results = attempts.map((attempt) =>
      attempt.status === 'fulfilled' ? attempt.value : null,
    );
    expect(results[0]?.sale.id).toBe(results[1]?.sale.id);
    expect(results.map((result) => result?.duplicate).sort()).toEqual([false, true]);

    const inventory = await inventoryState(fixture.tenantId, fixture.variantId);
    expect(inventory.onHandQuantity).toBe(4);
    const movements = await privileged.stockMovement.findMany({
      where: { tenantId: fixture.tenantId, inventoryId: fixture.inventoryId },
    });
    expect(movements).toHaveLength(1);
  });

  it('allows only one winner when walk-in and online checkout race for the final unit', async () => {
    const fixture = await seedInventory({ onHand: 1 });
    const online = await seedOnlineCart(fixture);
    const saleOperationId = ulid();

    const [saleResult, checkoutResult] = await Promise.allSettled([
      asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
        service.recordPhysicalSale(
          {
            catalogVariantId: fixture.variantId,
            operationId: saleOperationId,
            quantity: 1,
            channel: 'walk_in',
          },
          context,
        ),
      ),
      AuthContextManager.withContext(customerAuthContext(online.customerId), () =>
        orderRepository.createOrderFromCart(online.checkout),
      ),
    ]);

    expect([saleResult.status, checkoutResult.status].sort()).toEqual(['fulfilled', 'rejected']);

    const inventory = await inventoryState(fixture.tenantId, fixture.variantId);
    if (saleResult.status === 'fulfilled') {
      expect(inventory.onHandQuantity).toBe(0);
      expect(inventory.reservedQuantity).toBe(0);
    } else {
      expect(inventory.onHandQuantity).toBe(1);
      expect(inventory.reservedQuantity).toBe(1);
    }
    expect(
      inventory.onHandQuantity - inventory.reservedQuantity - inventory.allocatedQuantity,
    ).toBe(0);

    const movements = await privileged.stockMovement.findMany({
      where: { tenantId: fixture.tenantId, inventoryId: fixture.inventoryId },
    });
    expect(movements).toHaveLength(1);
    const orders = await privileged.order.findMany({
      where: { tenantId: fixture.tenantId, customerId: online.customerId },
    });
    expect(orders).toHaveLength(checkoutResult.status === 'fulfilled' ? 1 : 0);
  });

  it('replays one reversal safely and prevents a second compensating reversal', async () => {
    const fixture = await seedInventory({ onHand: 5 });
    const sale = await asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
      service.recordPhysicalSale(
        {
          catalogVariantId: fixture.variantId,
          operationId: ulid(),
          quantity: 2,
          channel: 'walk_in',
        },
        context,
      ),
    );
    const reversalOperationId = ulid();
    const reversalInput = {
      operationId: reversalOperationId,
      reason: 'Counter entry error corrected immediately',
    };

    const first = await asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
      service.reversePhysicalSale(sale.sale.id, reversalInput, context),
    );
    const replay = await asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
      service.reversePhysicalSale(sale.sale.id, reversalInput, context),
    );

    expect(first.duplicate).toBe(false);
    expect(replay.duplicate).toBe(true);
    expect(replay.sale.reversal?.movementId).toBe(first.sale.reversal?.movementId);

    await expect(
      asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
        service.reversePhysicalSale(
          sale.sale.id,
          { ...reversalInput, reason: 'A different reason for the same operation' },
          context,
        ),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
        service.reversePhysicalSale(
          sale.sale.id,
          { operationId: ulid(), reason: 'Attempted second reversal with another operation' },
          context,
        ),
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const reversalMovements = await privileged.stockMovement.findMany({
      where: { reversalOfMovementId: sale.sale.id },
    });
    expect(reversalMovements).toHaveLength(1);
    const inventory = await inventoryState(fixture.tenantId, fixture.variantId);
    expect(inventory.onHandQuantity).toBe(5);
  });

  it('converges concurrent identical reversal submissions to one compensating effect', async () => {
    const fixture = await seedInventory({ onHand: 5 });
    const sale = await asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
      service.recordPhysicalSale(
        {
          catalogVariantId: fixture.variantId,
          operationId: ulid(),
          quantity: 2,
          channel: 'walk_in',
        },
        context,
      ),
    );
    const reversalInput = {
      operationId: ulid(),
      reason: 'Concurrent retry of the same counter correction',
    };

    const attempts = await Promise.allSettled(
      Array.from({ length: 2 }, () =>
        asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
          service.reversePhysicalSale(sale.sale.id, reversalInput, context),
        ),
      ),
    );

    expect(attempts.map((attempt) => attempt.status)).toEqual(['fulfilled', 'fulfilled']);
    const results = attempts.map((attempt) =>
      attempt.status === 'fulfilled' ? attempt.value : null,
    );
    expect(results[0]?.sale.reversal?.movementId).toBe(results[1]?.sale.reversal?.movementId);
    expect(results.map((result) => result?.duplicate).sort()).toEqual([false, true]);

    const inventory = await inventoryState(fixture.tenantId, fixture.variantId);
    expect(inventory.onHandQuantity).toBe(5);
    const reversalMovements = await privileged.stockMovement.findMany({
      where: { reversalOfMovementId: sale.sale.id },
    });
    expect(reversalMovements).toHaveLength(1);
  });

  it('replays existing operations but rejects new physical sales for inactive inventory', async () => {
    const fixture = await seedInventory({ onHand: 3 });
    const replayInput = {
      catalogVariantId: fixture.variantId,
      operationId: ulid(),
      quantity: 1,
      channel: 'walk_in' as const,
    };
    const first = await asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
      service.recordPhysicalSale(replayInput, context),
    );
    await privileged.inventoryItem.update({
      where: { id: fixture.inventoryId },
      data: { isActive: false },
    });

    const replay = await asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
      service.recordPhysicalSale(replayInput, context),
    );
    expect(replay.duplicate).toBe(true);
    expect(replay.sale.id).toBe(first.sale.id);

    await expect(
      asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
        service.recordPhysicalSale(
          {
            catalogVariantId: fixture.variantId,
            operationId: ulid(),
            quantity: 1,
            channel: 'walk_in',
          },
          context,
        ),
      ),
    ).rejects.toMatchObject({ message: 'Inventory item is not active for physical sales' });

    const movements = await privileged.stockMovement.findMany({
      where: { tenantId: fixture.tenantId, inventoryId: fixture.inventoryId },
    });
    expect(movements).toHaveLength(1);
    const inventory = await inventoryState(fixture.tenantId, fixture.variantId);
    expect(inventory.onHandQuantity).toBe(2);
  });

  it('rolls back the movement evidence when stock availability fails', async () => {
    const fixture = await seedInventory({ onHand: 0 });

    await expect(
      asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
        service.recordPhysicalSale(
          {
            catalogVariantId: fixture.variantId,
            operationId: ulid(),
            quantity: 1,
            channel: 'walk_in',
          },
          context,
        ),
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const movements = await privileged.stockMovement.findMany({
      where: { tenantId: fixture.tenantId, inventoryId: fixture.inventoryId },
    });
    expect(movements).toHaveLength(0);
  });

  it('database guards reject non-exact reversals and nonphysical operation evidence', async () => {
    const fixture = await seedInventory({ onHand: 5 });
    const sale = await asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
      service.recordPhysicalSale(
        {
          catalogVariantId: fixture.variantId,
          operationId: ulid(),
          quantity: 2,
          channel: 'walk_in',
        },
        context,
      ),
    );

    await expect(
      asTenantDatabase(fixture.tenantId, fixture.actorAccountId, (db) =>
        db.stockMovement.create({
          data: {
            id: ulid(),
            tenantId: fixture.tenantId,
            inventoryId: fixture.inventoryId,
            catalogVariantId: fixture.variantId,
            movementType: 'increase',
            quantity: 1,
            reason: 'Partial reversal must not be direct evidence',
            reasonCode: 'physical_sale_reversal',
            operationId: ulid(),
            requestFingerprint: 'x'.repeat(64),
            channel: 'walk_in',
            reversalOfMovementId: sale.sale.id,
            initiatedBy: fixture.actorAccountId,
          },
        }),
      ),
    ).rejects.toThrow();

    await expect(
      asTenantDatabase(fixture.tenantId, fixture.actorAccountId, (db) =>
        db.stockMovement.create({
          data: {
            id: ulid(),
            tenantId: fixture.tenantId,
            inventoryId: fixture.inventoryId,
            movementType: 'increase',
            quantity: 1,
            reason: 'Ordinary adjustment cannot reserve retry evidence fields',
            reasonCode: 'correction',
            operationId: ulid(),
            requestFingerprint: 'y'.repeat(64),
            initiatedBy: fixture.actorAccountId,
          },
        }),
      ),
    ).rejects.toThrow();

    await expect(
      asTenantDatabase(fixture.tenantId, fixture.actorAccountId, (db) =>
        db.stockMovement.create({
          data: {
            id: ulid(),
            tenantId: fixture.tenantId,
            inventoryId: fixture.inventoryId,
            catalogVariantId: fixture.variantId,
            movementType: 'decrease',
            quantity: 0,
            reason: 'Physical sale quantity must be positive',
            reasonCode: 'physical_sale',
            operationId: ulid(),
            requestFingerprint: 'y'.repeat(64),
            channel: 'walk_in',
            initiatedBy: fixture.actorAccountId,
          },
        }),
      ),
    ).rejects.toThrow();

    await expect(
      asTenantDatabase(fixture.tenantId, fixture.actorAccountId, (db) =>
        db.stockMovement.create({
          data: {
            id: ulid(),
            tenantId: fixture.tenantId,
            inventoryId: fixture.inventoryId,
            catalogVariantId: fixture.variantId,
            movementType: 'decrease',
            quantity: 1,
            reason: 'Physical sale fingerprint must be present',
            reasonCode: 'physical_sale',
            operationId: ulid(),
            requestFingerprint: '',
            channel: 'walk_in',
            initiatedBy: fixture.actorAccountId,
          },
        }),
      ),
    ).rejects.toThrow();

    const ordinaryMovement = await asTenantDatabase(
      fixture.tenantId,
      fixture.actorAccountId,
      (db) =>
        db.stockMovement.create({
          data: {
            id: ulid(),
            tenantId: fixture.tenantId,
            inventoryId: fixture.inventoryId,
            movementType: 'increase',
            quantity: 1,
            reason: 'Ordinary adjustment without physical evidence',
            reasonCode: 'correction',
            initiatedBy: fixture.actorAccountId,
          },
        }),
    );
    expect(ordinaryMovement.id).toBeTruthy();

    await expect(
      privileged.stockMovement.update({
        where: { id: ordinaryMovement.id },
        data: { channel: 'walk_in' },
      }),
    ).rejects.toThrow();
    await expect(
      privileged.stockMovement.update({
        where: { id: ordinaryMovement.id },
        data: { catalogVariantId: fixture.variantId },
      }),
    ).rejects.toThrow();
    await expect(
      privileged.stockMovement.update({
        where: { id: ordinaryMovement.id },
        data: { requestFingerprint: 'y'.repeat(64) },
      }),
    ).rejects.toThrow();

    const sameTenantOther = await seedAdditionalInventory(fixture, { onHand: 3 });
    const otherTenantFixture = await seedInventory({ onHand: 3 });

    await expect(
      asTenantDatabase(fixture.tenantId, fixture.actorAccountId, (db) =>
        db.stockMovement.create({
          data: {
            id: ulid(),
            tenantId: fixture.tenantId,
            inventoryId: fixture.inventoryId,
            catalogVariantId: sameTenantOther.variantId,
            movementType: 'decrease',
            quantity: 1,
            reason: 'Mismatched variant evidence must not be direct evidence',
            reasonCode: 'physical_sale',
            operationId: ulid(),
            requestFingerprint: 'z'.repeat(64),
            channel: 'walk_in',
            initiatedBy: fixture.actorAccountId,
          },
        }),
      ),
    ).rejects.toThrow();

    await expect(
      asTenantDatabase(fixture.tenantId, fixture.actorAccountId, (db) =>
        db.inventoryStockCount.create({
          data: {
            id: ulid(),
            tenantId: fixture.tenantId,
            inventoryId: fixture.inventoryId,
            catalogVariantId: sameTenantOther.variantId,
            operationId: ulid(),
            requestFingerprint: 'z'.repeat(64),
            countedQuantity: 3,
            systemOnHandQuantity: 3,
            systemReservedQuantity: 0,
            systemAllocatedQuantity: 0,
            discrepancy: 0,
            committedShortfall: 0,
            countedByAccountId: fixture.actorAccountId,
          },
        }),
      ),
    ).rejects.toThrow();

    await expect(
      asTenantDatabase(fixture.tenantId, fixture.actorAccountId, (db) =>
        db.inventoryStockCount.create({
          data: {
            id: ulid(),
            tenantId: fixture.tenantId,
            inventoryId: otherTenantFixture.inventoryId,
            catalogVariantId: otherTenantFixture.variantId,
            operationId: ulid(),
            requestFingerprint: 'z'.repeat(64),
            countedQuantity: 3,
            systemOnHandQuantity: 3,
            systemReservedQuantity: 0,
            systemAllocatedQuantity: 0,
            discrepancy: 0,
            committedShortfall: 0,
            countedByAccountId: fixture.actorAccountId,
          },
        }),
      ),
    ).rejects.toThrow();

    const validDirectCount = await asTenantDatabase(
      fixture.tenantId,
      fixture.actorAccountId,
      (db) =>
        db.inventoryStockCount.create({
          data: {
            id: ulid(),
            tenantId: fixture.tenantId,
            inventoryId: fixture.inventoryId,
            catalogVariantId: fixture.variantId,
            operationId: ulid(),
            requestFingerprint: 'z'.repeat(64),
            countedQuantity: 3,
            systemOnHandQuantity: 3,
            systemReservedQuantity: 0,
            systemAllocatedQuantity: 0,
            discrepancy: 0,
            committedShortfall: 0,
            countedByAccountId: fixture.actorAccountId,
          },
        }),
    );
    expect(validDirectCount.id).toBeTruthy();
  });

  it('keeps sale history and reversal authority inside tenant boundaries', async () => {
    const fixtureA = await seedInventory({ onHand: 4 });
    const fixtureB = await seedInventory({ onHand: 4 });
    const saleOperationId = ulid();
    const sale = await asTenant(fixtureA.tenantId, fixtureA.actorAccountId, (context) =>
      service.recordPhysicalSale(
        {
          catalogVariantId: fixtureA.variantId,
          operationId: saleOperationId,
          quantity: 1,
          channel: 'walk_in',
        },
        context,
      ),
    );

    const tenantBHistory = await asTenant(fixtureB.tenantId, fixtureB.actorAccountId, (context) =>
      service.listPhysicalSales(context, { catalogVariantId: fixtureB.variantId, limit: 20 }),
    );
    expect(tenantBHistory.items).toHaveLength(0);

    await expect(
      asTenant(fixtureB.tenantId, fixtureB.actorAccountId, (context) =>
        service.reversePhysicalSale(
          sale.sale.id,
          { operationId: ulid(), reason: 'Cross tenant reversal must not succeed' },
          context,
        ),
      ),
    ).rejects.toThrow();
    await expect(
      asTenant(fixtureB.tenantId, fixtureB.actorAccountId, (context) =>
        service.recordPhysicalSale(
          {
            catalogVariantId: fixtureA.variantId,
            operationId: ulid(),
            quantity: 1,
            channel: 'walk_in',
          },
          context,
        ),
      ),
    ).rejects.toThrow();

    const tenantBIndependentSale = await asTenant(
      fixtureB.tenantId,
      fixtureB.actorAccountId,
      (context) =>
        service.recordPhysicalSale(
          {
            catalogVariantId: fixtureB.variantId,
            operationId: saleOperationId,
            quantity: 1,
            channel: 'walk_in',
          },
          context,
        ),
    );
    expect(tenantBIndependentSale.duplicate).toBe(false);
    expect(tenantBIndependentSale.sale.operationId).toBe(saleOperationId);

    const reversalRows = await privileged.stockMovement.findMany({
      where: { reversalOfMovementId: sale.sale.id },
    });
    expect(reversalRows).toHaveLength(0);
    const tenantBMovements = await privileged.stockMovement.findMany({
      where: { tenantId: fixtureB.tenantId },
    });
    expect(tenantBMovements).toHaveLength(1);
    expect(tenantBMovements[0]!.catalogVariantId).toBe(fixtureB.variantId);
  });

  it('records physical counts without changing stock and exposes committed shortfall', async () => {
    const fixture = await seedInventory({ onHand: 4, reserved: 2, allocated: 1 });
    const before = await inventoryState(fixture.tenantId, fixture.variantId);
    const operationId = ulid();
    const input = {
      catalogVariantId: fixture.variantId,
      operationId,
      countedQuantity: 1,
      notes: 'Shelf count during physical verification',
    };

    const count = await asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
      service.recordInventoryStockCount(input, context),
    );

    expect(count.duplicate).toBe(false);
    expect(count.quantities).toEqual({ onHand: 4, reserved: 2, allocated: 1, available: 1 });
    expect(count.count.systemOnHandQuantity).toBe(4);
    expect(count.count.systemReservedQuantity).toBe(2);
    expect(count.count.systemAllocatedQuantity).toBe(1);
    expect(count.count.discrepancy).toBe(-3);
    expect(count.count.committedShortfall).toBe(2);

    const replay = await asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
      service.recordInventoryStockCount(input, context),
    );
    expect(replay.duplicate).toBe(true);
    expect(replay.count.id).toBe(count.count.id);

    await expect(
      asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
        service.recordInventoryStockCount({ ...input, countedQuantity: 2 }, context),
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const latestCount = await asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
      service.recordInventoryStockCount(
        { ...input, operationId: ulid(), countedQuantity: 2 },
        context,
      ),
    );
    expect(latestCount.duplicate).toBe(false);
    expect(latestCount.count.discrepancy).toBe(-2);
    expect(latestCount.count.committedShortfall).toBe(1);

    const after = await inventoryState(fixture.tenantId, fixture.variantId);
    expect(after.onHandQuantity).toBe(before.onHandQuantity);
    expect(after.reservedQuantity).toBe(before.reservedQuantity);
    expect(after.allocatedQuantity).toBe(before.allocatedQuantity);
    expect(after.updatedAt).toEqual(before.updatedAt);

    await expect(
      privileged.inventoryStockCount.update({
        where: { id: count.count.id },
        data: { notes: 'Attempted evidence rewrite' },
      }),
    ).rejects.toThrow();
    await expect(
      privileged.inventoryStockCount.delete({
        where: { id: count.count.id },
      }),
    ).rejects.toThrow();

    const persistedCounts = await privileged.inventoryStockCount.findMany({
      where: { tenantId: fixture.tenantId, inventoryId: fixture.inventoryId },
    });
    expect(persistedCounts).toHaveLength(2);

    const operational = await asTenant(fixture.tenantId, fixture.actorAccountId, (context) =>
      inventoryRepository.listOperationalByTenant(fixture.tenantId, context, {
        page: 1,
        limit: 20,
      }),
    );
    const row = operational.items.find(
      (item: any) => item.catalogVariantId === fixture.variantId,
    ) as any;
    expect(row).toBeTruthy();
    expect(row.updatedAt).toBe(before.updatedAt.toISOString());
    expect(row.physicalVerification.lastCountedQuantity).toBe(2);
    expect(row.physicalVerification.lastDiscrepancy).toBe(-2);
    expect(row.physicalVerification.lastCommittedShortfall).toBe(1);
    expect(row.physicalVerification.lastVerifiedAt).toBe(latestCount.count.createdAt);
  });
});
