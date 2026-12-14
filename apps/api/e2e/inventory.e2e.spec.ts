import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import { TokenService } from '../src/infrastructure/token.service';

/** Inventory HTTP boundary e2e for tenant isolation, permission gating, and audit truthfulness. */
describe('Inventory API boundary E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;

  const tenantA = ulid();
  const tenantB = ulid();
  const productA = ulid();
  const productB = ulid();
  const variantA = ulid();
  const variantB = ulid();
  const untrackedVariantA = ulid();
  const inventoryA = ulid();
  const inventoryB = ulid();

  const managerIdentity = ulid();
  const operationsIdentity = ulid();
  const financeIdentity = ulid();
  const managerAccount = ulid();
  const operationsAccount = ulid();
  const financeAccount = ulid();

  let managerToken: string;
  let operationsToken: string;
  let financeToken: string;
  let customerToken: string;

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }

    privileged = createPrismaClient(adminDatabaseUrl);
    await privileged.$connect();
    await seedFixtures(privileged);

    const tokens = new TokenService();
    managerToken = await tokens.generateAccessToken({
      identityId: managerIdentity,
      accountId: managerAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });
    operationsToken = await tokens.generateAccessToken({
      identityId: operationsIdentity,
      accountId: operationsAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });
    financeToken = await tokens.generateAccessToken({
      identityId: financeIdentity,
      accountId: financeAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });
    customerToken = await tokens.generateAccessToken({
      identityId: ulid(),
      accountId: ulid(),
      scope: 'customer',
    });

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    server = app.getHttpServer();
  });

  afterAll(async () => {
    await app?.close();
    await privileged?.$disconnect();
  });

  async function seedFixtures(db: PrismaClient): Promise<void> {
    await db.$executeRawUnsafe(`
      INSERT INTO "ProductStatus" (code, label, description, "isPublic", "isOrderable", "sortOrder", "createdAt", "updatedAt") VALUES
        ('draft', 'Draft', 'Not public', false, false, 1, now(), now()),
        ('published', 'Published', 'Public and orderable', true, true, 2, now(), now()),
        ('inactive', 'Inactive', 'Withdrawn', false, false, 3, now(), now())
      ON CONFLICT (code) DO NOTHING
    `);

    await db.$executeRaw`
      INSERT INTO "Tenant" (id, name, status, "createdAt", "updatedAt") VALUES
        (${tenantA}, 'Inventory Boundary Tenant A', 'active', now(), now()),
        (${tenantB}, 'Inventory Boundary Tenant B', 'active', now(), now())`;

    await db.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${managerIdentity}, ${`inventory-manager-${tenantA}@example.com`}, 'active', now(), now()),
        (${operationsIdentity}, ${`inventory-operations-${tenantA}@example.com`}, 'active', now(), now()),
        (${financeIdentity}, ${`inventory-finance-${tenantA}@example.com`}, 'active', now(), now())`;

    await db.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${managerAccount}, ${managerIdentity}, 'tenant', ${tenantA}, 'active', now(), now()),
        (${operationsAccount}, ${operationsIdentity}, 'tenant', ${tenantA}, 'active', now(), now()),
        (${financeAccount}, ${financeIdentity}, 'tenant', ${tenantA}, 'active', now(), now())`;

    await db.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:inventory', 'tenant', 'view', 'View tenant inventory', now(), now()),
        ('act:inventory', 'tenant', 'act', 'Mutate tenant inventory', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await db.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('tenant_inventory_manager', 'tenant', 'Inventory Manager', 'Inventory fixture role', now(), now()),
        ('tenant_inventory_operations', 'tenant', 'Inventory Operations', 'Inventory read fixture role', now(), now()),
        ('tenant_inventory_finance', 'tenant', 'Inventory Finance', 'Inventory no-access fixture role', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await db.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
        (${ulid()}, 'tenant_inventory_manager', 'view:inventory', 'tenant', 'inventory boundary fixture'),
        (${ulid()}, 'tenant_inventory_manager', 'act:inventory', 'tenant', 'inventory boundary fixture'),
        (${ulid()}, 'tenant_inventory_operations', 'view:inventory', 'tenant', 'inventory boundary fixture')
      ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;
    await db.$executeRaw`
      INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
        (${ulid()}, ${managerAccount}, 'tenant_inventory_manager', ${managerAccount}, 'inventory boundary fixture', now()),
        (${ulid()}, ${operationsAccount}, 'tenant_inventory_operations', ${managerAccount}, 'inventory boundary fixture', now()),
        (${ulid()}, ${financeAccount}, 'tenant_inventory_finance', ${managerAccount}, 'inventory boundary fixture', now())`;

    await db.$executeRaw`
      INSERT INTO "Product" (id, "tenantId", slug, name, status, description, "createdAt", "updatedAt") VALUES
        (${productA}, ${tenantA}, ${`inventory-a-${tenantA}`}, 'Inventory Boundary Product A', 'published', 'tenant A product', now(), now()),
        (${productB}, ${tenantB}, ${`inventory-b-${tenantB}`}, 'Inventory Boundary Product B', 'published', 'tenant B product', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Variant" (id, "productId", "tenantId", sku, name, attributes, "createdAt", "updatedAt") VALUES
        (${variantA}, ${productA}, ${tenantA}, 'INV-BOUNDARY-A-001', 'Inventory A standard', '{}'::jsonb, now(), now()),
        (${untrackedVariantA}, ${productA}, ${tenantA}, 'INV-BOUNDARY-A-UNTRACKED', 'Inventory A untracked', '{}'::jsonb, now(), now()),
        (${variantB}, ${productB}, ${tenantB}, 'INV-BOUNDARY-B-001', 'Inventory B standard', '{}'::jsonb, now(), now())`;
    await db.$executeRaw`
      INSERT INTO inventory_items (id, tenant_id, catalog_variant_id, on_hand_quantity, reserved_quantity, allocated_quantity, is_active, is_sellable, low_stock_threshold, created_at, updated_at) VALUES
        (${inventoryA}, ${tenantA}, ${variantA}, 12, 2, 1, true, true, 3, now(), now()),
        (${inventoryB}, ${tenantB}, ${variantB}, 8, 0, 0, true, true, 2, now(), now())`;
  }

  it('requires tenant authentication and view:inventory for list reads', async () => {
    await request(server).get('/inventory').expect(401);
    await request(server)
      .get('/inventory')
      .set('authorization', `Bearer ${customerToken}`)
      .expect(403);
    await request(server)
      .get('/inventory')
      .set('authorization', `Bearer ${financeToken}`)
      .expect(403);
    await request(server)
      .get('/inventory')
      .set('authorization', `Bearer ${operationsToken}`)
      .expect(200);
  });

  it('lists only caller tenant inventory with product, SKU, and quantity composition', async () => {
    const response = await request(server)
      .get('/inventory')
      .set('authorization', `Bearer ${operationsToken}`)
      .expect(200);

    const row = response.body.items.find(
      (item: { inventoryId: string }) => item.inventoryId === inventoryA,
    );
    expect(row).toMatchObject({
      inventoryId: inventoryA,
      catalogVariantId: variantA,
      productId: productA,
      productName: 'Inventory Boundary Product A',
      variantName: 'Inventory A standard',
      sku: 'INV-BOUNDARY-A-001',
      quantities: { onHand: 12, reserved: 2, allocated: 1, available: 9 },
    });
    expect(
      response.body.items.some((item: { inventoryId: string }) => item.inventoryId === inventoryB),
    ).toBe(false);
  });

  it('permission-gates adjustment and reservation mutations', async () => {
    const adjustment = {
      catalogVariantId: variantA,
      adjustment: {
        adjustmentType: 'increase',
        quantity: 1,
        reason: 'Permission regression check',
      },
      metadata: { initiatedBy: 'client-supplied', reasonCode: 'restock' },
    };
    await request(server).post('/inventory/adjust').send(adjustment).expect(401);
    await request(server)
      .post('/inventory/adjust')
      .set('authorization', `Bearer ${customerToken}`)
      .send(adjustment)
      .expect(403);
    await request(server)
      .post('/inventory/adjust')
      .set('authorization', `Bearer ${operationsToken}`)
      .send(adjustment)
      .expect(403);
    await request(server)
      .post('/inventory/reserve')
      .set('authorization', `Bearer ${operationsToken}`)
      .send({ catalogVariantId: variantA, quantity: 1, purpose: 'cart' })
      .expect(403);
    await request(server)
      .post('/inventory/sellability')
      .set('authorization', `Bearer ${operationsToken}`)
      .send({
        catalogVariantId: variantA,
        isSellable: false,
        reason: 'Permission regression check',
        metadata: { initiatedBy: 'client-supplied' },
      })
      .expect(403);
    await request(server)
      .post('/inventory/allocate')
      .set('authorization', `Bearer ${operationsToken}`)
      .send({
        catalogVariantId: variantA,
        quantity: 1,
        purpose: 'order',
        referenceId: ulid(),
        metadata: { initiatedBy: 'client-supplied' },
      })
      .expect(403);
    await request(server)
      .post('/inventory/allocations/reverse')
      .set('authorization', `Bearer ${operationsToken}`)
      .send({
        allocationId: ulid(),
        metadata: { initiatedBy: 'client-supplied', reason: 'manual' },
      })
      .expect(403);
  });

  it('returns 404 for cross-tenant adjustment targets without changing either tenant inventory', async () => {
    await request(server)
      .post('/inventory/adjust')
      .set('authorization', `Bearer ${managerToken}`)
      .send({
        catalogVariantId: variantB,
        adjustment: {
          adjustmentType: 'increase',
          quantity: 1,
          reason: 'Cross tenant mutation regression',
        },
        metadata: { initiatedBy: 'client-supplied', reasonCode: 'correction' },
      })
      .expect(404);

    const unchanged = await privileged.inventoryItem.findUnique({ where: { id: inventoryB } });
    expect(unchanged?.onHandQuantity).toBe(8);
  });

  it('writes truthful increase audit evidence with reason code, actor, and correlation metadata', async () => {
    const response = await request(server)
      .post('/inventory/adjust')
      .set('authorization', `Bearer ${managerToken}`)
      .send({
        catalogVariantId: variantA,
        adjustment: {
          adjustmentType: 'increase',
          quantity: 3,
          reason: 'Received verified supplier stock',
        },
        metadata: {
          initiatedBy: 'client-supplied',
          reasonCode: 'restock',
          notes: 'Boundary regression',
        },
      })
      .expect(200);

    expect(response.body.movementId).toBeTruthy();
    expect(response.body.auditReference).toBeTruthy();
    expect(response.body.correlationReference).toBeTruthy();
    expect(response.body.quantities).toMatchObject({
      onHand: 15,
      reserved: 2,
      allocated: 1,
      available: 12,
    });

    const movement = await privileged.stockMovement.findUnique({
      where: { id: response.body.movementId },
    });
    expect(movement).toMatchObject({
      tenantId: tenantA,
      inventoryId: inventoryA,
      movementType: 'increase',
      quantity: 3,
      reason: 'Received verified supplier stock',
      reasonCode: 'restock',
      initiatedBy: managerAccount,
    });

    const auditEvent = await privileged.inventoryAuditEvent.findFirst({
      where: { inventoryId: inventoryA, eventType: 'inventory_updated' },
      orderBy: { createdAt: 'desc' },
    });
    expect(auditEvent).toMatchObject({
      reason: 'Received verified supplier stock',
      initiatedBy: managerAccount,
    });
    expect(response.body.auditReference).toBe(auditEvent?.id);
    expect(auditEvent?.metadata).toMatchObject({
      movementId: response.body.movementId,
      reasonCode: 'restock',
      notes: 'Boundary regression',
      correlationId: response.body.correlationReference,
    });
  });

  it('records decrease movements as decreases rather than positive absolute stock levels', async () => {
    const response = await request(server)
      .post('/inventory/adjust')
      .set('authorization', `Bearer ${managerToken}`)
      .send({
        catalogVariantId: variantA,
        adjustment: {
          adjustmentType: 'decrease',
          quantity: 2,
          reason: 'Damaged units removed from stock',
        },
        metadata: { initiatedBy: 'client-supplied', reasonCode: 'damage' },
      })
      .expect(200);

    const movement = await privileged.stockMovement.findUnique({
      where: { id: response.body.movementId },
    });
    expect(movement).toMatchObject({ movementType: 'decrease', quantity: 2, reasonCode: 'damage' });
    expect(response.body.quantities).toMatchObject({
      onHand: 13,
      reserved: 2,
      allocated: 1,
      available: 10,
    });
  });

  it('lists only catalog variants that are not yet tracked by inventory', async () => {
    const response = await request(server)
      .get('/inventory/untracked-variants')
      .set('authorization', `Bearer ${operationsToken}`)
      .expect(200);

    expect(
      response.body.items.some(
        (item: { catalogVariantId: string }) => item.catalogVariantId === untrackedVariantA,
      ),
    ).toBe(true);
    expect(
      response.body.items.some(
        (item: { catalogVariantId: string }) => item.catalogVariantId === variantA,
      ),
    ).toBe(false);
    expect(
      response.body.items.some(
        (item: { catalogVariantId: string }) => item.catalogVariantId === variantB,
      ),
    ).toBe(false);
  });

  it('initializes inventory explicitly with opening movement and audit evidence', async () => {
    const initializeBody = {
      catalogVariantId: untrackedVariantA,
      openingQuantity: 4,
      isSellable: false,
      lowStockThreshold: 1,
      reason: 'Start tracking verified supplier stock',
      metadata: {
        initiatedBy: 'client-supplied',
        reasonCode: 'restock',
        notes: 'Initialization regression',
      },
    };
    await request(server).post('/inventory/initialize').send(initializeBody).expect(401);
    await request(server)
      .post('/inventory/initialize')
      .set('authorization', `Bearer ${operationsToken}`)
      .send(initializeBody)
      .expect(403);

    const response = await request(server)
      .post('/inventory/initialize')
      .set('authorization', `Bearer ${managerToken}`)
      .send(initializeBody)
      .expect(201);

    expect(response.body).toMatchObject({
      success: true,
      catalogVariantId: untrackedVariantA,
      quantities: { onHand: 4, reserved: 0, allocated: 0, available: 4 },
      status: { isActive: true, isSellable: false, lowStockThreshold: 1 },
    });
    expect(response.body.movementId).toBeTruthy();
    expect(response.body.auditReference).toBeTruthy();

    const initialized = await privileged.inventoryItem.findUnique({
      where: { id: response.body.inventoryId },
    });
    expect(initialized).toMatchObject({
      tenantId: tenantA,
      catalogVariantId: untrackedVariantA,
      onHandQuantity: 4,
      isSellable: false,
      lowStockThreshold: 1,
    });
    const movement = await privileged.stockMovement.findUnique({
      where: { id: response.body.movementId },
    });
    expect(movement).toMatchObject({
      movementType: 'increase',
      quantity: 4,
      reasonCode: 'restock',
      initiatedBy: managerAccount,
    });
    const auditEvent = await privileged.inventoryAuditEvent.findUnique({
      where: { id: response.body.auditReference },
    });
    expect(auditEvent).toMatchObject({
      eventType: 'inventory_created',
      initiatedBy: managerAccount,
    });

    const untrackedAfter = await request(server)
      .get('/inventory/untracked-variants')
      .set('authorization', `Bearer ${operationsToken}`)
      .expect(200);
    expect(
      untrackedAfter.body.items.some(
        (item: { catalogVariantId: string }) => item.catalogVariantId === untrackedVariantA,
      ),
    ).toBe(false);
  });

  it('rejects duplicate initialization without creating another inventory row', async () => {
    await request(server)
      .post('/inventory/initialize')
      .set('authorization', `Bearer ${managerToken}`)
      .send({
        catalogVariantId: untrackedVariantA,
        openingQuantity: 0,
        isSellable: false,
        reason: 'Duplicate initialization regression',
        metadata: { initiatedBy: 'client-supplied', reasonCode: 'restock' },
      })
      .expect(409);

    const rows = await privileged.inventoryItem.findMany({
      where: { tenantId: tenantA, catalogVariantId: untrackedVariantA },
    });
    expect(rows).toHaveLength(1);
  });

  it('sets sellability explicitly and writes trigger audit evidence', async () => {
    const response = await request(server)
      .post('/inventory/sellability')
      .set('authorization', `Bearer ${managerToken}`)
      .send({
        catalogVariantId: untrackedVariantA,
        isSellable: true,
        reason: 'Verified stock approved for sale',
        metadata: { initiatedBy: 'client-supplied', notes: 'Sellability regression' },
      })
      .expect(200);

    expect(response.body).toMatchObject({
      success: true,
      catalogVariantId: untrackedVariantA,
      isSellable: true,
    });
    expect(response.body.auditReference).toBeTruthy();
    const updated = await privileged.inventoryItem.findFirst({
      where: { tenantId: tenantA, catalogVariantId: untrackedVariantA },
    });
    expect(updated?.isSellable).toBe(true);
    const auditEvent = await privileged.inventoryAuditEvent.findUnique({
      where: { id: response.body.auditReference },
    });
    expect(auditEvent).toMatchObject({
      eventType: 'inventory_updated',
      initiatedBy: managerAccount,
      reason: 'Verified stock approved for sale',
    });

    await request(server)
      .post('/inventory/sellability')
      .set('authorization', `Bearer ${managerToken}`)
      .send({
        catalogVariantId: untrackedVariantA,
        isSellable: true,
        reason: 'Repeated no-op sellability decision',
        metadata: { initiatedBy: 'client-supplied' },
      })
      .expect(409);
  });

  it('persists and releases the exact reservation quantity through durable reservation rows', async () => {
    const before = await privileged.inventoryItem.findUniqueOrThrow({ where: { id: inventoryA } });
    const referenceId = ulid();
    const response = await request(server)
      .post('/inventory/reserve')
      .set('authorization', `Bearer ${managerToken}`)
      .send({
        catalogVariantId: variantA,
        quantity: 2,
        purpose: 'manual',
        referenceId,
        metadata: { initiatedBy: 'client-supplied', notes: 'Durable reservation regression' },
      })
      .expect(201);

    const reservationId = response.body.reservation.id;
    expect(reservationId).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i);
    expect(response.body.quantities).toMatchObject({
      onHand: before.onHandQuantity,
      reserved: before.reservedQuantity + 2,
      allocated: before.allocatedQuantity,
      available: before.onHandQuantity - before.reservedQuantity - before.allocatedQuantity - 2,
    });

    const reservation = await privileged.inventoryReservation.findUnique({
      where: { id: reservationId },
    });
    expect(reservation).toMatchObject({
      tenantId: tenantA,
      inventoryId: inventoryA,
      quantity: 2,
      purpose: 'manual',
      status: 'active',
      referenceId,
    });
    const movement = await privileged.stockMovement.findUnique({ where: { id: reservationId } });
    expect(movement).toMatchObject({
      movementType: 'reservation',
      quantity: 2,
      referenceId,
      initiatedBy: managerAccount,
    });

    const release = await request(server)
      .post('/inventory/release')
      .set('authorization', `Bearer ${managerToken}`)
      .send({
        reservationId,
        metadata: {
          initiatedBy: 'client-supplied',
          reason: 'manual',
          notes: 'Release durable reservation regression',
        },
      })
      .expect(200);

    expect(release.body).toMatchObject({
      success: true,
      reservation: { id: reservationId, catalogVariantId: variantA, quantity: 2 },
      quantities: {
        onHand: before.onHandQuantity,
        reserved: before.reservedQuantity,
        allocated: before.allocatedQuantity,
        available: before.onHandQuantity - before.reservedQuantity - before.allocatedQuantity,
      },
    });
    const released = await privileged.inventoryReservation.findUnique({
      where: { id: reservationId },
    });
    expect(released).toMatchObject({ status: 'released' });
    expect(released?.releasedAt).toBeTruthy();
    const releaseMovement = await privileged.stockMovement.findFirst({
      where: {
        tenantId: tenantA,
        inventoryId: inventoryA,
        movementType: 'release',
        referenceId: reservationId,
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(releaseMovement).toMatchObject({ quantity: 2, initiatedBy: managerAccount });

    await request(server)
      .post('/inventory/release')
      .set('authorization', `Bearer ${managerToken}`)
      .send({ reservationId, metadata: { initiatedBy: 'client-supplied', reason: 'manual' } })
      .expect(409);
  });

  it('rejects oversubscribing reservations before durable writes', async () => {
    const current = await privileged.inventoryItem.findUniqueOrThrow({ where: { id: inventoryA } });
    const excessive =
      current.onHandQuantity - current.reservedQuantity - current.allocatedQuantity + 1;
    await request(server)
      .post('/inventory/reserve')
      .set('authorization', `Bearer ${managerToken}`)
      .send({
        catalogVariantId: variantA,
        quantity: excessive,
        purpose: 'manual',
        metadata: { initiatedBy: 'client-supplied', notes: 'Oversubscription regression' },
      })
      .expect(409);

    const unchanged = await privileged.inventoryItem.findUniqueOrThrow({
      where: { id: inventoryA },
    });
    expect(unchanged.reservedQuantity).toBe(current.reservedQuantity);
  });

  it('persists allocations and reverses them as explicit compensating actions', async () => {
    const before = await privileged.inventoryItem.findUniqueOrThrow({ where: { id: inventoryA } });
    const referenceId = ulid();
    const response = await request(server)
      .post('/inventory/allocate')
      .set('authorization', `Bearer ${managerToken}`)
      .send({
        catalogVariantId: variantA,
        quantity: 1,
        purpose: 'order',
        referenceId,
        metadata: { initiatedBy: 'client-supplied', notes: 'Allocation regression' },
      })
      .expect(201);

    const allocationId = response.body.allocation.id;
    expect(allocationId).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i);
    expect(response.body.quantities).toMatchObject({
      onHand: before.onHandQuantity,
      reserved: before.reservedQuantity,
      allocated: before.allocatedQuantity + 1,
      available: before.onHandQuantity - before.reservedQuantity - before.allocatedQuantity - 1,
    });
    const allocation = await privileged.inventoryAllocation.findUnique({
      where: { id: allocationId },
    });
    expect(allocation).toMatchObject({
      tenantId: tenantA,
      inventoryId: inventoryA,
      quantity: 1,
      purpose: 'order',
      referenceId,
      reversedAt: null,
    });
    const allocationMovement = await privileged.stockMovement.findUnique({
      where: { id: allocationId },
    });
    expect(allocationMovement).toMatchObject({
      movementType: 'allocation',
      quantity: 1,
      referenceId,
      initiatedBy: managerAccount,
    });

    const reversal = await request(server)
      .post('/inventory/allocations/reverse')
      .set('authorization', `Bearer ${managerToken}`)
      .send({
        allocationId,
        metadata: {
          initiatedBy: 'client-supplied',
          reason: 'manual',
          notes: 'Reverse allocation regression',
        },
      })
      .expect(200);
    expect(reversal.body).toMatchObject({
      success: true,
      allocation: { id: allocationId, catalogVariantId: variantA, quantity: 1 },
      quantities: {
        onHand: before.onHandQuantity,
        reserved: before.reservedQuantity,
        allocated: before.allocatedQuantity,
        available: before.onHandQuantity - before.reservedQuantity - before.allocatedQuantity,
      },
    });
    const reversed = await privileged.inventoryAllocation.findUnique({
      where: { id: allocationId },
    });
    expect(reversed?.reversedAt).toBeTruthy();
    const deallocation = await privileged.stockMovement.findFirst({
      where: {
        tenantId: tenantA,
        inventoryId: inventoryA,
        movementType: 'deallocation',
        referenceId: allocationId,
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(deallocation).toMatchObject({ quantity: 1, initiatedBy: managerAccount });

    await request(server)
      .post('/inventory/allocations/reverse')
      .set('authorization', `Bearer ${managerToken}`)
      .send({ allocationId, metadata: { initiatedBy: 'client-supplied', reason: 'manual' } })
      .expect(409);
  });
});
