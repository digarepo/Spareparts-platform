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
 * COD collection boundary e2e: explicit full-cash recording, idempotent
 * replay, completion gating, governed reversal, tenant isolation, and
 * customer-visible collection state.
 */
describe('Order collections API boundary E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;

  const tenantA = ulid();
  const tenantB = ulid();
  const customerA = ulid();
  const customerB = ulid();
  const managerIdentity = ulid();
  const viewerIdentity = ulid();
  const managerAccount = ulid();
  const viewerAccount = ulid();

  const codConfirmedOrder = ulid();
  const codLifecycleOrder = ulid();
  const codPendingOrder = ulid();
  const onlineOrder = ulid();
  const tenantBOrder = ulid();
  const variantA = ulid();

  let managerToken: string;
  let viewerToken: string;
  let customerToken: string;

  const COD_METADATA = JSON.stringify({ paymentMethodId: 'cash_on_delivery' });
  const ONLINE_METADATA = JSON.stringify({ paymentMethodId: 'mobile_money' });

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl)
      throw new Error('SEED_DATABASE_URL and TEST_DATABASE_URL are required');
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
    viewerToken = await tokens.generateAccessToken({
      identityId: viewerIdentity,
      accountId: viewerAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });
    customerToken = await tokens.generateAccessToken({
      identityId: ulid(),
      accountId: customerA,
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
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await privileged?.$disconnect();
  });

  async function seedFixtures(db: PrismaClient): Promise<void> {
    await db.$executeRawUnsafe(`
      INSERT INTO "OrderStatus" (code, label, description, "isModifiable", "isTerminal", "allowsAddressUpdates", "sortOrder", "createdAt", "updatedAt") VALUES
        ('pending', 'Pending', 'Awaiting confirmation', true, false, true, 1, now(), now()),
        ('confirmed', 'Confirmed', 'Accepted by tenant', true, false, false, 2, now(), now()),
        ('in_progress', 'In progress', 'Being prepared', true, false, false, 3, now(), now()),
        ('shipped', 'Shipped', 'Handed to delivery', false, false, false, 4, now(), now()),
        ('completed', 'Completed', 'Complete', false, true, false, 5, now(), now()),
        ('cancelled', 'Cancelled', 'Cancelled', false, true, false, 6, now(), now()),
        ('failed', 'Failed', 'Failed', true, false, false, 7, now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await db.$executeRaw`
      INSERT INTO "Tenant" (id, name, status, "createdAt", "updatedAt") VALUES
        (${tenantA}, 'Collections Boundary A', 'active', now(), now()),
        (${tenantB}, 'Collections Boundary B', 'active', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${managerIdentity}, ${`collections-manager-${tenantA}@example.com`}, 'active', now(), now()),
        (${viewerIdentity}, ${`collections-viewer-${tenantA}@example.com`}, 'active', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${managerAccount}, ${managerIdentity}, 'tenant', ${tenantA}, 'active', now(), now()),
        (${viewerAccount}, ${viewerIdentity}, 'tenant', ${tenantA}, 'active', now(), now())`;
    await db.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:orders', 'tenant', 'view', 'View tenant orders', now(), now()),
        ('act:orders', 'tenant', 'act', 'Perform tenant order actions', now(), now()),
        ('act:collections', 'tenant', 'act', 'Record and reverse COD collections', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await db.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('tenant_collection_manager', 'tenant', 'Collection Manager', 'Collection fixture role', now(), now()),
        ('tenant_collection_viewer', 'tenant', 'Collection Viewer', 'Collection read fixture role', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await db.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
        (${ulid()}, 'tenant_collection_manager', 'view:orders', 'tenant', 'collections fixture'),
        (${ulid()}, 'tenant_collection_manager', 'act:orders', 'tenant', 'collections fixture'),
        (${ulid()}, 'tenant_collection_manager', 'act:collections', 'tenant', 'collections fixture'),
        (${ulid()}, 'tenant_collection_viewer', 'view:orders', 'tenant', 'collections fixture')
      ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;
    await db.$executeRaw`
      INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
        (${ulid()}, ${managerAccount}, 'tenant_collection_manager', ${managerAccount}, 'collections fixture', now()),
        (${ulid()}, ${viewerAccount}, 'tenant_collection_viewer', ${managerAccount}, 'collections fixture', now())`;

    const address = JSON.stringify({
      street: '1 Collection Road',
      city: 'Addis Ababa',
      state: 'Addis Ababa',
      country: 'ET',
    });
    await db.$executeRaw`
      INSERT INTO orders (id, customer_id, tenant_id, status, currency, subtotal_amount, tax_amount, shipping_amount, total_amount, shipping_address, billing_address, total_items, metadata, created_at, updated_at) VALUES
        (${codConfirmedOrder}, ${customerA}, ${tenantA}, 'confirmed', 'ETB', '200.00', '30.00', '10.00', '240.00', ${address}::jsonb, ${address}::jsonb, 2, ${COD_METADATA}::jsonb, now(), now()),
        (${codLifecycleOrder}, ${customerA}, ${tenantA}, 'confirmed', 'ETB', '100.00', '15.00', '0.00', '115.00', ${address}::jsonb, ${address}::jsonb, 1, ${COD_METADATA}::jsonb, now(), now()),
        (${codPendingOrder}, ${customerA}, ${tenantA}, 'pending', 'ETB', '50.00', '7.50', '0.00', '57.50', ${address}::jsonb, ${address}::jsonb, 1, ${COD_METADATA}::jsonb, now(), now()),
        (${onlineOrder}, ${customerA}, ${tenantA}, 'confirmed', 'ETB', '80.00', '12.00', '0.00', '92.00', ${address}::jsonb, ${address}::jsonb, 1, ${ONLINE_METADATA}::jsonb, now(), now()),
        (${tenantBOrder}, ${customerB}, ${tenantB}, 'confirmed', 'ETB', '40.00', '6.00', '0.00', '46.00', ${address}::jsonb, ${address}::jsonb, 1, ${COD_METADATA}::jsonb, now(), now())`;
    await db.$executeRaw`
      INSERT INTO order_items (id, order_id, customer_id, tenant_id, catalog_variant_id, quantity, unit_price, total_price, product_name, variant_name, created_at) VALUES
        (${ulid()}, ${codConfirmedOrder}, ${customerA}, ${tenantA}, ${variantA}, 2, '100.00', '200.00', 'Boundary Brake Kit', 'Standard', now()),
        (${ulid()}, ${codLifecycleOrder}, ${customerA}, ${tenantA}, ${variantA}, 1, '100.00', '100.00', 'Boundary Brake Kit', 'Standard', now()),
        (${ulid()}, ${codPendingOrder}, ${customerA}, ${tenantA}, ${variantA}, 1, '50.00', '50.00', 'Boundary Brake Kit', 'Standard', now()),
        (${ulid()}, ${onlineOrder}, ${customerA}, ${tenantA}, ${variantA}, 1, '80.00', '80.00', 'Boundary Brake Kit', 'Standard', now()),
        (${ulid()}, ${tenantBOrder}, ${customerB}, ${tenantB}, ${ulid()}, 1, '40.00', '40.00', 'Tenant B Part', 'Standard', now())`;
  }

  it('rejects collection recording without act:collections', async () => {
    await request(server)
      .post(`/orders/tenant/orders/${codConfirmedOrder}/collection`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ collectedAmount: '240.00', receiptReference: 'RCPT-V-1' })
      .expect(403);
  });

  it('rejects invalid and mismatched collection amounts', async () => {
    await request(server)
      .post(`/orders/tenant/orders/${codConfirmedOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '100.00' })
      .expect(409);
    await request(server)
      .post(`/orders/tenant/orders/${codConfirmedOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '300.00' })
      .expect(409);
    await request(server)
      .post(`/orders/tenant/orders/${codConfirmedOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: 'not-a-number' })
      .expect(400);
  });

  it('rejects collection on pending orders and non-COD obligations', async () => {
    await request(server)
      .post(`/orders/tenant/orders/${codPendingOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '57.50' })
      .expect(409);
    await request(server)
      .post(`/orders/tenant/orders/${onlineOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '92.00' })
      .expect(409);
  });

  it('enforces tenant isolation on collection recording and reads', async () => {
    await request(server)
      .post(`/orders/tenant/orders/${tenantBOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '46.00' })
      .expect(404);
    await request(server)
      .get(`/orders/tenant/orders/${tenantBOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(404);
  });

  it('records a full collection idempotently with audit evidence', async () => {
    const first = await request(server)
      .post(`/orders/tenant/orders/${codConfirmedOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '240.00', receiptReference: 'RCPT-001' })
      .expect(201);
    expect(first.body.collection.status).toBe('recorded');
    expect(first.body.collection.expectedAmount).toBe('240.00');
    expect(first.body.collection.collectedAmount).toBe('240.00');
    expect(first.body.collection.currency).toBe('ETB');
    expect(first.body.collection.receiptReference).toBe('RCPT-001');
    expect(first.body.collection.recordedBy).toBe(managerAccount);
    expect(first.body.alreadyRecorded).toBe(false);

    // Idempotent replay returns the same record rather than duplicating.
    const replay = await request(server)
      .post(`/orders/tenant/orders/${codConfirmedOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '240.00', receiptReference: 'RCPT-DUP' })
      .expect(201);
    expect(replay.body.collection.id).toBe(first.body.collection.id);
    expect(replay.body.alreadyRecorded).toBe(true);

    const rows = await privileged.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM order_payment_collections
      WHERE order_id = ${codConfirmedOrder} AND status = 'recorded'`;
    expect(Number(rows[0].count)).toBe(1);

    // Never fabricates provider artifacts.
    const payments = await privileged.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM payments WHERE order_id = ${codConfirmedOrder}`;
    expect(Number(payments[0].count)).toBe(0);
  });

  it('blocks COD completion until collection is recorded, then allows it', async () => {
    await request(server)
      .patch(`/orders/tenant/orders/${codLifecycleOrder}/status`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ targetStatus: 'in_progress', reason: 'Preparing' })
      .expect(200);
    await request(server)
      .patch(`/orders/tenant/orders/${codLifecycleOrder}/status`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ targetStatus: 'shipped', reason: 'Handed to customer delivery' })
      .expect(200);

    // Failed delivery state must never imply payment; and an uncollected COD
    // order cannot reach normal financial completion.
    const blocked = await request(server)
      .patch(`/orders/tenant/orders/${codLifecycleOrder}/status`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ targetStatus: 'completed', reason: 'Delivered' })
      .expect(409);
    expect(String(blocked.body?.error?.message ?? '')).toContain(
      'ORDER_REQUIRES_RECORDED_COLLECTION',
    );

    const collected = await request(server)
      .post(`/orders/tenant/orders/${codLifecycleOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '115.00', receiptReference: 'RCPT-LC-1' })
      .expect(201);
    expect(collected.body.collection.status).toBe('recorded');

    await request(server)
      .patch(`/orders/tenant/orders/${codLifecycleOrder}/status`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ targetStatus: 'completed', reason: 'Delivered and collected' })
      .expect(200);

    const order = await privileged.order.findUnique({ where: { id: codLifecycleOrder } });
    expect(order?.status).toBe('completed');
  });

  it('requires a reason for reversal and preserves the original record', async () => {
    await request(server)
      .post(`/orders/tenant/orders/${codConfirmedOrder}/collection/reverse`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({})
      .expect(400);
    await request(server)
      .post(`/orders/tenant/orders/${codConfirmedOrder}/collection/reverse`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: 'short' })
      .expect(400);

    const reversed = await request(server)
      .post(`/orders/tenant/orders/${codConfirmedOrder}/collection/reverse`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: 'Customer returned goods; cash handed back in full' })
      .expect(201);
    expect(reversed.body.collection.status).toBe('reversed');
    expect(reversed.body.collection.reversalReason).toContain('cash handed back');
    expect(reversed.body.collection.reversedBy).toBe(managerAccount);

    // A second reversal has no active collection to act on.
    await request(server)
      .post(`/orders/tenant/orders/${codConfirmedOrder}/collection/reverse`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: 'Attempting double reversal must fail' })
      .expect(409);

    // The original evidence is preserved, never deleted.
    const rows = await privileged.$queryRaw<{ status: string }[]>`
      SELECT status FROM order_payment_collections WHERE order_id = ${codConfirmedOrder}`;
    expect(rows.map((row) => row.status)).toEqual(['reversed']);
  });

  it('permits re-recording after a governed reversal', async () => {
    const recorded = await request(server)
      .post(`/orders/tenant/orders/${codConfirmedOrder}/collection`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ collectedAmount: '240.00', receiptReference: 'RCPT-RE-1' })
      .expect(201);
    expect(recorded.body.collection.status).toBe('recorded');

    const rows = await privileged.$queryRaw<{ status: string }[]>`
      SELECT status FROM order_payment_collections
      WHERE order_id = ${codConfirmedOrder} ORDER BY created_at`;
    expect(rows.map((row) => row.status)).toEqual(['reversed', 'recorded']);
  });

  it('exposes collection state to the customer order response', async () => {
    const response = await request(server)
      .get(`/orders/${codConfirmedOrder}`)
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(200);
    expect(response.body.collection?.status).toBe('recorded');
    expect(response.body.collection?.collectedAmount).toBe('240.00');
    expect(response.body.collection?.receiptReference).toBe('RCPT-RE-1');
    // Actor internals are stripped from the customer projection.
    expect(response.body.collection?.recordedBy).toBeUndefined();
  });

  it('projects collection state into tenant order summaries', async () => {
    const list = await request(server)
      .get('/orders/tenant/orders?page=1&limit=20')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const codEntry = list.body.orders.find(
      (entry: { id: string }) => entry.id === codConfirmedOrder,
    );
    expect(codEntry.paymentStatus).toBe('collected');
    const onlineEntry = list.body.orders.find((entry: { id: string }) => entry.id === onlineOrder);
    expect(onlineEntry.paymentStatus).toBe('not_recorded');
  });

  it('serializes racing recordings through the unique active-collection index', async () => {
    const raceOrder = ulid();
    const address = JSON.stringify({
      street: '1 Collection Road',
      city: 'Addis Ababa',
      state: 'Addis Ababa',
      country: 'ET',
    });
    await privileged.$executeRaw`
      INSERT INTO orders (id, customer_id, tenant_id, status, currency, subtotal_amount, tax_amount, shipping_amount, total_amount, shipping_address, billing_address, total_items, metadata, created_at, updated_at) VALUES
        (${raceOrder}, ${customerA}, ${tenantA}, 'confirmed', 'ETB', '10.00', '1.50', '0.00', '11.50', ${address}::jsonb, ${address}::jsonb, 1, ${COD_METADATA}::jsonb, now(), now())`;
    await privileged.$executeRaw`
      INSERT INTO order_items (id, order_id, customer_id, tenant_id, catalog_variant_id, quantity, unit_price, total_price, product_name, variant_name, created_at) VALUES
        (${ulid()}, ${raceOrder}, ${customerA}, ${tenantA}, ${variantA}, 1, '10.00', '10.00', 'Boundary Brake Kit', 'Standard', now())`;

    const results = await Promise.all([
      request(server)
        .post(`/orders/tenant/orders/${raceOrder}/collection`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ collectedAmount: '11.50', receiptReference: 'RACE-A' }),
      request(server)
        .post(`/orders/tenant/orders/${raceOrder}/collection`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ collectedAmount: '11.50', receiptReference: 'RACE-B' }),
    ]);
    const ids = results.map((r) => r.body.collection?.id);
    for (const res of results) expect(res.status).toBe(201);
    expect(ids[0]).toBe(ids[1]);

    const rows = await privileged.$queryRaw<{ count: bigint }[]>`
      SELECT count(*)::bigint AS count FROM order_payment_collections
      WHERE order_id = ${raceOrder} AND status = 'recorded'`;
    expect(Number(rows[0].count)).toBe(1);
  });
});
