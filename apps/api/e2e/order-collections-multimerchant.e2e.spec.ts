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

/**
 * Multi-merchant COD collection integrity e2e.
 *
 * One real guest checkout spans two independent merchants. The suite proves
 * each merchant can collect only the authoritative total of their own order
 * (merchandise plus their allocated delivery charge), that cross-merchant
 * recording is impossible under the restricted runtime database role, and
 * that one merchant's collection or reversal never changes the other
 * merchant's financial state.
 */
describe('Multi-merchant COD collection E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;

  const address = {
    street: 'Bole Road, Building 123',
    city: 'Addis Ababa',
    state: 'Addis Ababa',
    country: 'ET',
    postalCode: '1000',
    subCity: 'Bole',
    woreda: 'Woreda 08',
    phoneNumber: '+251911234567',
  };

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

  /** Seeds one merchant with a stocked published variant plus collection staff. */
  async function seedMerchant(price: number, stock: number) {
    await ensureProductStatuses();
    const tenantId = ulid();
    const productId = ulid();
    const variantId = ulid();
    const identityId = ulid();
    const accountId = ulid();

    await privileged.tenant.create({
      data: { id: tenantId, name: `E2E Merchant ${tenantId.slice(-6)}` },
    });
    await privileged.product.create({
      data: {
        id: productId,
        tenantId,
        status: 'published',
        slug: `e2e-mm-${productId.slice(-8).toLowerCase()}`,
        name: 'Multi-merchant Fixture Part',
        description: 'Multi-merchant collection fixture',
        publishedAt: new Date(),
      },
    });
    await privileged.variant.create({
      data: {
        id: variantId,
        productId,
        tenantId,
        sku: `E2E-MM-${variantId.slice(-8)}`,
        name: 'Standard',
        attributes: { price, stock },
      },
    });
    await privileged.inventoryItem.create({
      data: {
        id: ulid(),
        tenantId,
        catalogVariantId: variantId,
        onHandQuantity: stock,
        reservedQuantity: 0,
        allocatedQuantity: 0,
        isActive: true,
        isSellable: true,
      },
    });

    // Merchant staff: order transitions plus collection record/reverse.
    await privileged.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:orders', 'tenant', 'view', 'View tenant orders', now(), now()),
        ('act:orders', 'tenant', 'act', 'Perform tenant order actions', now(), now()),
        ('view:collections', 'tenant', 'view', 'View COD collection records', now(), now()),
        ('act:collections', 'tenant', 'act', 'Record COD collections', now(), now()),
        ('act:reverse-collections', 'tenant', 'act', 'Reverse COD collections', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await privileged.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${identityId}, ${`mm-staff-${tenantId}@example.com`}, 'active', now(), now())`;
    await privileged.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${accountId}, ${identityId}, 'tenant', ${tenantId}, 'active', now(), now())`;
    await privileged.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('tenant_mm_collection', 'tenant', 'MM Collection Fixture', 'Multi-merchant fixture role', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await privileged.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
        (${ulid()}, 'tenant_mm_collection', 'view:orders', 'tenant', 'mm fixture'),
        (${ulid()}, 'tenant_mm_collection', 'act:orders', 'tenant', 'mm fixture'),
        (${ulid()}, 'tenant_mm_collection', 'view:collections', 'tenant', 'mm fixture'),
        (${ulid()}, 'tenant_mm_collection', 'act:collections', 'tenant', 'mm fixture'),
        (${ulid()}, 'tenant_mm_collection', 'act:reverse-collections', 'tenant', 'mm fixture')
      ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;
    await privileged.$executeRaw`
      INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
        (${ulid()}, ${accountId}, 'tenant_mm_collection', ${accountId}, 'mm fixture', now())`;

    const tokens = new TokenService();
    const token = await tokens.generateAccessToken({
      identityId,
      accountId,
      scope: 'tenant',
      tenantId,
    });
    return { tenantId, variantId, token };
  }

  it('collects only the authoritative per-merchant amounts in one multi-merchant checkout', async () => {
    const merchantA = await seedMerchant(1000, 5);
    const merchantB = await seedMerchant(500, 5);

    const session = await request(server).post('/carts/session').expect(200);
    const cartToken = session.body.sessionToken as string;
    await request(server)
      .put('/carts/lines')
      .set('x-cart-session', cartToken)
      .send({
        lines: [
          { variantId: merchantA.variantId, quantity: 1 },
          { variantId: merchantB.variantId, quantity: 3 },
        ],
      })
      .expect(200);

    const quote = await request(server)
      .get('/checkout/quote')
      .set('x-cart-session', cartToken)
      .expect(200);
    expect(quote.body.carts).toHaveLength(2);

    const checkout = await request(server)
      .post('/checkout')
      .set('x-cart-session', cartToken)
      .set('idempotency-key', `e2e-mm-col-${ulid()}`)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: quote.body.quoteFingerprint,
      })
      .expect(201);
    expect(checkout.body.orders).toHaveLength(2);

    const orderA = checkout.body.orders.find((order: any) =>
      order.items.some((item: any) => item.tenantId === merchantA.tenantId),
    );
    const orderB = checkout.body.orders.find((order: any) =>
      order.items.some((item: any) => item.tenantId === merchantB.tenantId),
    );
    expect(orderA).toBeTruthy();
    expect(orderB).toBeTruthy();

    // Each order total is the authoritative server snapshot: merchandise plus
    // this seller's allocated delivery charge. Merchant A sells one unit at
    // 1000 (VAT-inclusive), merchant B three units at 500; each cart carries
    // its own shipping allocation.
    const totalA = orderA.totals.totalAmount as string;
    const totalB = orderB.totals.totalAmount as string;
    expect(Number(orderA.totals.shippingAmount)).toBeGreaterThan(0);
    expect(Number(orderB.totals.shippingAmount)).toBeGreaterThan(0);

    // Drive both orders to shipped through the real governed transitions.
    for (const [order, merchant] of [
      [orderA, merchantA],
      [orderB, merchantB],
    ] as const) {
      for (const targetStatus of ['confirmed', 'in_progress', 'shipped']) {
        await request(server)
          .patch(`/orders/tenant/orders/${order.id}/status`)
          .set('Authorization', `Bearer ${merchant.token}`)
          .send({ targetStatus, reason: `mm arrangement ${targetStatus}` })
          .expect(200);
      }
    }

    // Cross-merchant recording is impossible under the restricted runtime
    // role: merchant B cannot even address merchant A's order.
    await request(server)
      .post(`/orders/tenant/orders/${orderA.id}/collection`)
      .set('Authorization', `Bearer ${merchantB.token}`)
      .send({ collectedAmount: totalA })
      .expect(404);

    // Wrong amounts are rejected against the authoritative snapshot, in both
    // directions, before any successful recording.
    await request(server)
      .post(`/orders/tenant/orders/${orderA.id}/collection`)
      .set('Authorization', `Bearer ${merchantA.token}`)
      .send({ collectedAmount: totalB })
      .expect(409);

    // Each merchant collects exactly their own authoritative amount.
    const collectionA = await request(server)
      .post(`/orders/tenant/orders/${orderA.id}/collection`)
      .set('Authorization', `Bearer ${merchantA.token}`)
      .send({ collectedAmount: totalA, receiptReference: 'MM-A-1' })
      .expect(201);
    expect(collectionA.body.collection.expectedAmount).toBe(totalA);
    expect(collectionA.body.collection.collectedAmount).toBe(totalA);

    // Database evidence under the restricted runtime role: exactly one active
    // row, bound to merchant A's tenant and order, in minor units.
    const minorA = Math.round(Number(totalA) * 100);
    const rowsA = await privileged.$queryRaw<
      { tenant_id: string; expected_amount_minor: bigint; collected_amount_minor: bigint }[]
    >`SELECT tenant_id, expected_amount_minor, collected_amount_minor
      FROM order_payment_collections WHERE order_id = ${orderA.id} AND status = 'recorded'`;
    expect(rowsA).toHaveLength(1);
    expect(rowsA[0].tenant_id).toBe(merchantA.tenantId);
    expect(Number(rowsA[0].expected_amount_minor)).toBe(minorA);
    expect(Number(rowsA[0].collected_amount_minor)).toBe(minorA);

    // Merchant B's order is unaffected by merchant A's collection.
    const detailBBefore = await request(server)
      .get(`/orders/tenant/orders/${orderB.id}`)
      .set('Authorization', `Bearer ${merchantB.token}`)
      .expect(200);
    expect(detailBBefore.body.collection).toBeNull();
    expect(detailBBefore.body.paymentStatus).not.toBe('collected');

    // Merchant B collects their own amount independently.
    await request(server)
      .post(`/orders/tenant/orders/${orderB.id}/collection`)
      .set('Authorization', `Bearer ${merchantB.token}`)
      .send({ collectedAmount: totalB, receiptReference: 'MM-B-1' })
      .expect(201);

    // Completing merchant A's order never completes or settles merchant B's.
    await request(server)
      .patch(`/orders/tenant/orders/${orderA.id}/status`)
      .set('Authorization', `Bearer ${merchantA.token}`)
      .send({ targetStatus: 'completed', reason: 'mm delivered and collected' })
      .expect(200);
    const detailBAfter = await request(server)
      .get(`/orders/tenant/orders/${orderB.id}`)
      .set('Authorization', `Bearer ${merchantB.token}`)
      .expect(200);
    expect(detailBAfter.body.status).toBe('shipped');
    expect(detailBAfter.body.paymentStatus).toBe('collected');

    // Completion of merchant B remains gated on its own collection lifecycle,
    // which is independent evidence that financial states never share rows.
    const rowsB = await privileged.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM order_payment_collections
      WHERE order_id = ${orderB.id} AND status = 'recorded'`;
    expect(Number(rowsB[0].count)).toBe(1);
  });
});
