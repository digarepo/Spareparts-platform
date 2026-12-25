import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';

import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import { TokenService } from '../src/infrastructure/token.service';

/**
 * HTTP boundary evidence for physical inventory operations under the
 * restricted runtime database role. The service-level integration suite owns
 * concurrency invariants; this suite owns authentication, permission,
 * tenant-scope, replay, and transport behavior.
 */
describe('Physical inventory E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('DATABASE_URL/SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    privileged = createPrismaClient(adminDatabaseUrl);
    await privileged.$connect();

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    server = app.getHttpServer();
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await privileged?.$disconnect();
  });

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

  async function seedMerchant(options: { stock: number; includeActPermission?: boolean }) {
    await ensureProductStatuses();
    const tenantId = ulid();
    const productId = ulid();
    const variantId = ulid();
    const inventoryId = ulid();
    const identityId = ulid();
    const accountId = ulid();
    const viewerIdentityId = ulid();
    const viewerAccountId = ulid();

    await privileged.tenant.create({
      data: { id: tenantId, name: `Physical E2E ${tenantId.slice(-6)}` },
    });
    await privileged.product.create({
      data: {
        id: productId,
        tenantId,
        status: 'published',
        slug: `physical-e2e-${productId.slice(-8).toLowerCase()}`,
        name: 'Physical E2E Part',
        description: 'Physical inventory boundary fixture',
        publishedAt: new Date(),
      },
    });
    await privileged.variant.create({
      data: {
        id: variantId,
        productId,
        tenantId,
        sku: `PE2E-${variantId.slice(-8)}`,
        name: 'Counter unit',
        attributes: { price: 100, stock: options.stock },
      },
    });
    await privileged.inventoryItem.create({
      data: {
        id: inventoryId,
        tenantId,
        catalogVariantId: variantId,
        onHandQuantity: options.stock,
        reservedQuantity: 1,
        allocatedQuantity: 0,
        isActive: true,
        isSellable: true,
      },
    });

    await privileged.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:inventory', 'tenant', 'view', 'View tenant inventory', now(), now()),
        ('act:inventory', 'tenant', 'act', 'Perform tenant inventory actions', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await privileged.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('tenant_physical_inventory_operator', 'tenant', 'Physical Inventory Operator', 'Physical inventory fixture role', now(), now()),
        ('tenant_physical_inventory_viewer', 'tenant', 'Physical Inventory Viewer', 'Physical inventory read-only fixture role', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await privileged.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
        (${ulid()}, 'tenant_physical_inventory_operator', 'view:inventory', 'tenant', 'physical inventory fixture'),
        (${ulid()}, 'tenant_physical_inventory_operator', 'act:inventory', 'tenant', 'physical inventory fixture'),
        (${ulid()}, 'tenant_physical_inventory_viewer', 'view:inventory', 'tenant', 'physical inventory fixture')
      ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;

    for (const [memberAccountId, memberIdentityId, email, roleCode] of [
      [
        accountId,
        identityId,
        `physical-operator-${tenantId}@example.com`,
        'tenant_physical_inventory_operator',
      ],
      [
        viewerAccountId,
        viewerIdentityId,
        `physical-viewer-${tenantId}@example.com`,
        'tenant_physical_inventory_viewer',
      ],
    ] as const) {
      await privileged.$executeRaw`
        INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
          (${memberIdentityId}, ${email}, 'active', now(), now())`;
      await privileged.$executeRaw`
        INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
          (${memberAccountId}, ${memberIdentityId}, 'tenant', ${tenantId}, 'active', now(), now())`;
      await privileged.$executeRaw`
        INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
          (${ulid()}, ${memberAccountId}, ${roleCode}, ${memberAccountId}, 'physical inventory fixture', now())`;
    }

    const tokens = new TokenService();
    const token = await tokens.generateAccessToken({
      identityId,
      accountId,
      scope: 'tenant',
      tenantId,
    });
    const viewerToken = await tokens.generateAccessToken({
      identityId: viewerIdentityId,
      accountId: viewerAccountId,
      scope: 'tenant',
      tenantId,
    });

    return { tenantId, variantId, inventoryId, accountId, token, viewerToken };
  }

  it('enforces authentication, tenant inventory permission, replay, reversal, and isolation', async () => {
    const merchantA = await seedMerchant({ stock: 15 });
    const merchantB = await seedMerchant({ stock: 15 });
    const saleOperationId = ulid();
    const saleBody = {
      catalogVariantId: merchantA.variantId,
      operationId: saleOperationId,
      quantity: 2,
      channel: 'walk_in',
      reference: 'E2E-COUNTER-1',
    };

    await request(server).post('/inventory/physical-sales').send(saleBody).expect(401);
    await request(server)
      .post('/inventory/physical-sales')
      .set('Authorization', `Bearer ${merchantA.viewerToken}`)
      .send(saleBody)
      .expect(403);

    const sale = await request(server)
      .post('/inventory/physical-sales')
      .set('Authorization', `Bearer ${merchantA.token}`)
      .send(saleBody)
      .expect(200);
    expect(sale.body.duplicate).toBe(false);
    expect(sale.body.quantities).toEqual({ onHand: 13, reserved: 1, allocated: 0, available: 12 });
    expect(sale.body.sale.operationId).toBe(saleOperationId);
    expect(sale.body.sale.status).toBe('completed');
    expect(sale.body.auditReference).toBeTruthy();
    expect(sale.body.correlationReference).toBeTruthy();
    expect(sale.body).not.toHaveProperty('auditEventId');

    const replay = await request(server)
      .post('/inventory/physical-sales')
      .set('Authorization', `Bearer ${merchantA.token}`)
      .send(saleBody)
      .expect(200);
    expect(replay.body.duplicate).toBe(true);
    expect(replay.body.sale.id).toBe(sale.body.sale.id);
    expect(replay.body.quantities).toEqual({
      onHand: 13,
      reserved: 1,
      allocated: 0,
      available: 12,
    });

    const conflictingReuse = await request(server)
      .post('/inventory/physical-sales')
      .set('Authorization', `Bearer ${merchantA.token}`)
      .send({ ...saleBody, quantity: 3 })
      .expect(409);
    expect(conflictingReuse.body.error.details).toEqual(
      expect.objectContaining({ reason: 'operation_id_conflict' }),
    );

    const ownHistory = await request(server)
      .get(`/inventory/physical-sales?catalogVariantId=${merchantA.variantId}`)
      .set('Authorization', `Bearer ${merchantA.viewerToken}`)
      .expect(200);
    expect(ownHistory.body.items).toHaveLength(1);
    expect(ownHistory.body.items[0].id).toBe(sale.body.sale.id);

    const otherHistory = await request(server)
      .get(`/inventory/physical-sales?catalogVariantId=${merchantB.variantId}`)
      .set('Authorization', `Bearer ${merchantB.token}`)
      .expect(200);
    expect(otherHistory.body.items).toHaveLength(0);

    await request(server)
      .get('/inventory/physical-sales')
      .set('Authorization', `Bearer ${merchantB.token}`)
      .expect(400);

    await request(server)
      .post(`/inventory/physical-sales/${sale.body.sale.id}/reversal`)
      .set('Authorization', `Bearer ${merchantB.token}`)
      .send({ operationId: ulid(), reason: 'Cross tenant reversal must not succeed' })
      .expect(404);

    await request(server)
      .post(`/inventory/physical-sales/${sale.body.sale.id}/reversal`)
      .set('Authorization', `Bearer ${merchantA.token}`)
      .send({ operationId: ulid(), reason: 'bad' })
      .expect(400);

    const reversalBody = {
      operationId: ulid(),
      reason: 'Counter entry error corrected immediately',
    };
    const reversal = await request(server)
      .post(`/inventory/physical-sales/${sale.body.sale.id}/reversal`)
      .set('Authorization', `Bearer ${merchantA.token}`)
      .send(reversalBody)
      .expect(200);
    expect(reversal.body.duplicate).toBe(false);
    expect(reversal.body.sale.status).toBe('reversed');
    expect(reversal.body.quantities).toEqual({
      onHand: 15,
      reserved: 1,
      allocated: 0,
      available: 14,
    });

    const reversalReplay = await request(server)
      .post(`/inventory/physical-sales/${sale.body.sale.id}/reversal`)
      .set('Authorization', `Bearer ${merchantA.token}`)
      .send(reversalBody)
      .expect(200);
    expect(reversalReplay.body.duplicate).toBe(true);
    expect(reversalReplay.body.sale.reversal.movementId).toBe(
      reversal.body.sale.reversal.movementId,
    );

    await request(server)
      .post(`/inventory/physical-sales/${sale.body.sale.id}/reversal`)
      .set('Authorization', `Bearer ${merchantA.token}`)
      .send({ operationId: ulid(), reason: 'Attempted second reversal with fresh operation' })
      .expect(409);
  });

  it('records and exposes stock-count evidence without allowing unauthorized mutation', async () => {
    const merchant = await seedMerchant({ stock: 4 });
    const countBody = {
      catalogVariantId: merchant.variantId,
      operationId: ulid(),
      countedQuantity: 1,
      notes: 'Shelf count during physical verification',
    };

    await request(server)
      .post('/inventory/stock-counts')
      .set('Authorization', `Bearer ${merchant.viewerToken}`)
      .send(countBody)
      .expect(403);

    const count = await request(server)
      .post('/inventory/stock-counts')
      .set('Authorization', `Bearer ${merchant.token}`)
      .send(countBody)
      .expect(200);
    expect(count.body.duplicate).toBe(false);
    expect(count.body.count.countedQuantity).toBe(1);
    expect(count.body.count.systemReservedQuantity).toBe(1);
    expect(count.body.count.committedShortfall).toBe(0);
    expect(count.body.quantities).toEqual({ onHand: 4, reserved: 1, allocated: 0, available: 3 });

    const replay = await request(server)
      .post('/inventory/stock-counts')
      .set('Authorization', `Bearer ${merchant.token}`)
      .send(countBody)
      .expect(200);
    expect(replay.body.duplicate).toBe(true);
    expect(replay.body.count.id).toBe(count.body.count.id);

    await request(server)
      .get('/inventory/stock-counts')
      .set('Authorization', `Bearer ${merchant.viewerToken}`)
      .expect(400);

    const history = await request(server)
      .get(`/inventory/stock-counts?catalogVariantId=${merchant.variantId}`)
      .set('Authorization', `Bearer ${merchant.viewerToken}`)
      .expect(200);
    expect(history.body.items).toHaveLength(1);
    expect(history.body.items[0].id).toBe(count.body.count.id);
  });
});
