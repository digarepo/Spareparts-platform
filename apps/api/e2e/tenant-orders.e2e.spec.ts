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

/** Tenant order HTTP boundary e2e for isolation, privacy, permissions, transitions, and audit evidence. */
describe('Tenant orders API boundary E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;

  const tenantA = ulid();
  const tenantB = ulid();
  const customerA = ulid();
  const customerB = ulid();
  const managerIdentity = ulid();
  const viewerIdentity = ulid();
  const financeIdentity = ulid();
  const managerAccount = ulid();
  const viewerAccount = ulid();
  const financeAccount = ulid();
  const pendingOrder = ulid();
  const cancellingOrder = ulid();
  const lifecycleOrder = ulid();
  const lifecycleItem = ulid();
  const tenantBOrder = ulid();
  const pendingItem = ulid();
  const cancellingItem = ulid();
  const tenantBItem = ulid();
  const inventoryA = ulid();
  const reservationA = ulid();
  const variantA = ulid();

  let managerToken: string;
  let viewerToken: string;
  let financeToken: string;
  let customerToken: string;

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
    financeToken = await tokens.generateAccessToken({
      identityId: financeIdentity,
      accountId: financeAccount,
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
        (${tenantA}, 'Tenant Orders Boundary A', 'active', now(), now()),
        (${tenantB}, 'Tenant Orders Boundary B', 'active', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${managerIdentity}, ${`orders-manager-${tenantA}@example.com`}, 'active', now(), now()),
        (${viewerIdentity}, ${`orders-viewer-${tenantA}@example.com`}, 'active', now(), now()),
        (${financeIdentity}, ${`orders-finance-${tenantA}@example.com`}, 'active', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${managerAccount}, ${managerIdentity}, 'tenant', ${tenantA}, 'active', now(), now()),
        (${viewerAccount}, ${viewerIdentity}, 'tenant', ${tenantA}, 'active', now(), now()),
        (${financeAccount}, ${financeIdentity}, 'tenant', ${tenantA}, 'active', now(), now())`;
    await db.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:orders', 'tenant', 'view', 'View tenant orders', now(), now()),
        ('act:orders', 'tenant', 'act', 'Perform tenant order actions', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await db.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('tenant_order_manager', 'tenant', 'Order Manager', 'Order fixture role', now(), now()),
        ('tenant_order_viewer', 'tenant', 'Order Viewer', 'Order read fixture role', now(), now()),
        ('tenant_order_finance', 'tenant', 'Order Finance', 'Order no-access fixture role', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await db.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
        (${ulid()}, 'tenant_order_manager', 'view:orders', 'tenant', 'orders boundary fixture'),
        (${ulid()}, 'tenant_order_manager', 'act:orders', 'tenant', 'orders boundary fixture'),
        (${ulid()}, 'tenant_order_viewer', 'view:orders', 'tenant', 'orders boundary fixture')
      ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;
    await db.$executeRaw`
      INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
        (${ulid()}, ${managerAccount}, 'tenant_order_manager', ${managerAccount}, 'orders boundary fixture', now()),
        (${ulid()}, ${viewerAccount}, 'tenant_order_viewer', ${managerAccount}, 'orders boundary fixture', now()),
        (${ulid()}, ${financeAccount}, 'tenant_order_finance', ${managerAccount}, 'orders boundary fixture', now())`;

    const address = JSON.stringify({
      street: '1 Boundary Road',
      city: 'Addis Ababa',
      state: 'Addis Ababa',
      country: 'ET',
    });
    await db.$executeRaw`
      INSERT INTO orders (id, customer_id, tenant_id, status, currency, subtotal_amount, tax_amount, shipping_amount, total_amount, shipping_address, billing_address, total_items, created_at, updated_at) VALUES
        (${pendingOrder}, ${customerA}, ${tenantA}, 'pending', 'ETB', '100.00', '15.00', '10.00', '125.00', ${address}::jsonb, ${address}::jsonb, 99, now(), now()),
        (${cancellingOrder}, ${customerA}, ${tenantA}, 'confirmed', 'ETB', '200.00', '30.00', '0.00', '230.00', ${address}::jsonb, ${address}::jsonb, 2, now(), now()),
        (${tenantBOrder}, ${customerB}, ${tenantB}, 'pending', 'ETB', '50.00', '7.50', '5.00', '62.50', ${address}::jsonb, ${address}::jsonb, 1, now(), now()),
        (${lifecycleOrder}, ${customerA}, ${tenantA}, 'confirmed', 'ETB', '300.00', '45.00', '0.00', '345.00', ${address}::jsonb, ${address}::jsonb, 1, now(), now())`;
    await db.$executeRaw`
      INSERT INTO order_items (id, order_id, customer_id, tenant_id, catalog_variant_id, quantity, unit_price, total_price, product_name, variant_name, created_at) VALUES
        (${pendingItem}, ${pendingOrder}, ${customerA}, ${tenantA}, ${variantA}, 2, '50.00', '100.00', 'Boundary Brake Kit', 'Standard', now()),
        (${cancellingItem}, ${cancellingOrder}, ${customerA}, ${tenantA}, ${variantA}, 2, '100.00', '200.00', 'Boundary Brake Kit', 'Standard', now()),
        (${tenantBItem}, ${tenantBOrder}, ${customerB}, ${tenantB}, ${ulid()}, 1, '50.00', '50.00', 'Tenant B Part', 'Standard', now()),
        (${lifecycleItem}, ${lifecycleOrder}, ${customerA}, ${tenantA}, ${variantA}, 1, '300.00', '300.00', 'Boundary Brake Kit', 'Standard', now())`;
    await db.$executeRaw`
      INSERT INTO inventory_items (id, tenant_id, catalog_variant_id, on_hand_quantity, reserved_quantity, allocated_quantity, is_active, is_sellable, created_at, updated_at) VALUES
        (${inventoryA}, ${tenantA}, ${variantA}, 5, 2, 0, true, true, now(), now())`;
    await db.$executeRaw`
      INSERT INTO inventory_reservations (id, tenant_id, inventory_id, quantity, purpose, status, reference_id, created_at) VALUES
        (${reservationA}, ${tenantA}, ${inventoryA}, 2, 'order', 'active', ${cancellingItem}, now())`;
    await db.$executeRaw`UPDATE order_items SET inventory_reservation_id = ${reservationA} WHERE id = ${cancellingItem}`;
    await db.$executeRaw`
      INSERT INTO order_status_history (id, order_id, tenant_id, previous_status, new_status, changed_by, actor_type, reason, changed_at) VALUES
        (${ulid()}, ${pendingOrder}, ${tenantA}, null, 'pending', ${customerA}, 'customer', 'Order created', now())`;
  }

  it('requires tenant scope and view:orders for reads', async () => {
    await request(server).get('/orders/tenant/orders').expect(401);
    await request(server)
      .get('/orders/tenant/orders')
      .set('authorization', `Bearer ${customerToken}`)
      .expect(403);
    await request(server)
      .get('/orders/tenant/orders')
      .set('authorization', `Bearer ${financeToken}`)
      .expect(403);
    await request(server)
      .get('/orders/tenant/orders')
      .set('authorization', `Bearer ${viewerToken}`)
      .expect(200);
  });

  it('lists only caller tenant orders through the privacy-safe contract', async () => {
    const response = await request(server)
      .get('/orders/tenant/orders?page=1&limit=20&status=pending')
      .set('authorization', `Bearer ${viewerToken}`)
      .expect(200);

    const listedPending = response.body.orders.find(
      (order: { id: string }) => order.id === pendingOrder,
    );
    expect(listedPending).toMatchObject({ totalItems: 2, lineCount: 1 });
    expect(response.body.orders.some((order: { id: string }) => order.id === tenantBOrder)).toBe(
      false,
    );
    expect(response.body.orders[0]).not.toHaveProperty('customerId');
    expect(response.body.orders[0]).not.toHaveProperty('addresses');
    expect(response.body.pagination).toMatchObject({ page: 1, limit: 20 });

    const search = await request(server)
      .get(`/orders/tenant/orders?search=${pendingOrder.slice(0, 12)}`)
      .set('authorization', `Bearer ${viewerToken}`)
      .expect(200);
    expect(search.body.orders.some((order: { id: string }) => order.id === pendingOrder)).toBe(
      true,
    );
  });

  it('returns tenant-scoped detail with lines and timeline but no customer PII projection', async () => {
    const response = await request(server)
      .get(`/orders/tenant/orders/${pendingOrder}`)
      .set('authorization', `Bearer ${viewerToken}`)
      .expect(200);

    expect(response.body).toMatchObject({
      id: pendingOrder,
      status: 'pending',
      totalAmount: '125.00',
      totalItems: 2,
      lineCount: 1,
      paymentStatus: 'not_recorded',
      fulfillmentStatus: 'not_started',
    });
    expect(response.body.items).toHaveLength(1);
    expect(response.body.items[0]).toMatchObject({
      productName: 'Boundary Brake Kit',
      quantity: 2,
      fulfilledQuantity: 0,
    });
    expect(response.body.fulfillments).toEqual([]);
    expect(response.body.timeline.length).toBeGreaterThan(0);
    expect(response.body).not.toHaveProperty('customerId');
    expect(response.body).not.toHaveProperty('addresses');
    await request(server)
      .get(`/orders/tenant/orders/${tenantBOrder}`)
      .set('authorization', `Bearer ${viewerToken}`)
      .expect(404);
  });

  it('records order views per staff account without leaking between accounts', async () => {
    // The viewer's authorized detail read records their view; repeat reads
    // stay idempotent via the (order, account) upsert.
    const detail = await request(server)
      .get(`/orders/tenant/orders/${pendingOrder}`)
      .set('authorization', `Bearer ${viewerToken}`)
      .expect(200);
    expect(detail.body.lastViewedAt).toBeTruthy();

    const viewerList = await request(server)
      .get(`/orders/tenant/orders?search=${pendingOrder.slice(0, 12)}`)
      .set('authorization', `Bearer ${viewerToken}`)
      .expect(200);
    expect(
      viewerList.body.orders.find((order: { id: string }) => order.id === pendingOrder)
        ?.lastViewedAt,
    ).toBeTruthy();

    // A different staff member's projection is unaffected: the same order
    // still reads as unviewed to them.
    const managerList = await request(server)
      .get(`/orders/tenant/orders?search=${pendingOrder.slice(0, 12)}`)
      .set('authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(
      managerList.body.orders.find((order: { id: string }) => order.id === pendingOrder)
        ?.lastViewedAt,
    ).toBeNull();
  });

  it('permission-gates tenant transitions and audits confirmation truthfully', async () => {
    const body = {
      targetStatus: 'confirmed',
      reason: 'Tenant verified stock and accepted the order',
    };
    await request(server)
      .patch(`/orders/tenant/orders/${pendingOrder}/status`)
      .send(body)
      .expect(401);
    await request(server)
      .patch(`/orders/tenant/orders/${pendingOrder}/status`)
      .set('authorization', `Bearer ${viewerToken}`)
      .send(body)
      .expect(403);

    const response = await request(server)
      .patch(`/orders/tenant/orders/${pendingOrder}/status`)
      .set('authorization', `Bearer ${managerToken}`)
      .send(body)
      .expect(200);

    expect(response.body).toMatchObject({
      success: true,
      orderId: pendingOrder,
      previousStatus: 'pending',
      newStatus: 'confirmed',
    });
    const audit = await privileged.orderTransitionAudit.findUnique({
      where: { id: response.body.auditReference },
    });
    expect(audit).toMatchObject({
      orderId: pendingOrder,
      tenantId: tenantA,
      targetStatus: 'confirmed',
      previousStatus: 'pending',
      newStatus: 'confirmed',
      outcome: 'success',
      actorAccountId: managerAccount,
      actorScope: 'tenant',
      actorType: 'tenant',
      reason: body.reason,
    });
    expect(audit?.correlationId).toBeTruthy();
    const history = await privileged.orderStatusHistory.findUnique({
      where: { id: audit?.statusHistoryId ?? '' },
    });
    expect(history).toMatchObject({
      orderId: pendingOrder,
      tenantId: tenantA,
      previousStatus: 'pending',
      newStatus: 'confirmed',
      changedBy: managerAccount,
      actorType: 'tenant',
      reason: body.reason,
    });

    await request(server)
      .patch(`/orders/tenant/orders/${pendingOrder}/status`)
      .set('authorization', `Bearer ${managerToken}`)
      .send(body)
      .expect(409);
    const failureAudit = await privileged.orderTransitionAudit.findFirst({
      where: { orderId: pendingOrder, outcome: 'failure' },
      orderBy: { createdAt: 'desc' },
    });
    expect(failureAudit).toMatchObject({
      tenantId: tenantA,
      targetStatus: 'confirmed',
      outcome: 'failure',
      actorAccountId: managerAccount,
      failureReason: 'http_409',
    });
  });

  it('cancels atomically, releases the reservation, and writes compensating inventory evidence', async () => {
    const response = await request(server)
      .patch(`/orders/tenant/orders/${cancellingOrder}/status`)
      .set('authorization', `Bearer ${managerToken}`)
      .send({
        targetStatus: 'cancelled',
        reason: 'Customer requested cancellation before fulfilment',
      })
      .expect(200);

    expect(response.body).toMatchObject({
      success: true,
      orderId: cancellingOrder,
      previousStatus: 'confirmed',
      newStatus: 'cancelled',
    });
    const order = await privileged.order.findUnique({ where: { id: cancellingOrder } });
    const reservation = await privileged.inventoryReservation.findUnique({
      where: { id: reservationA },
    });
    const inventory = await privileged.inventoryItem.findUnique({ where: { id: inventoryA } });
    const movement = await privileged.stockMovement.findFirst({
      where: { inventoryId: inventoryA, movementType: 'release' },
      orderBy: { createdAt: 'desc' },
    });
    expect(order?.status).toBe('cancelled');
    expect(reservation?.status).toBe('released');
    expect(inventory?.reservedQuantity).toBe(0);
    expect(movement).toMatchObject({ tenantId: tenantA, quantity: 2, initiatedBy: managerAccount });
  });

  it('drives the explicit forward lifecycle to completion with audit evidence at every step', async () => {
    // confirmed -> completed directly must be rejected: the state machine
    // requires the explicit intermediate governed transitions.
    await request(server)
      .patch(`/orders/tenant/orders/${lifecycleOrder}/status`)
      .set('authorization', `Bearer ${managerToken}`)
      .send({ targetStatus: 'completed', reason: 'Skipping preparation must not be possible' })
      .expect(409);
    // Backwards and terminal-inconsistent transitions must be rejected.
    await request(server)
      .patch(`/orders/tenant/orders/${lifecycleOrder}/status`)
      .set('authorization', `Bearer ${managerToken}`)
      .send({ targetStatus: 'shipped', reason: 'Cannot ship before preparation starts' })
      .expect(409);

    for (const [targetStatus, previousStatus] of [
      ['in_progress', 'confirmed'],
      ['shipped', 'in_progress'],
      ['completed', 'shipped'],
    ] as const) {
      const reason = `Explicit merchant transition to ${targetStatus}`;
      const response = await request(server)
        .patch(`/orders/tenant/orders/${lifecycleOrder}/status`)
        .set('authorization', `Bearer ${managerToken}`)
        .send({ targetStatus, reason })
        .expect(200);
      expect(response.body).toMatchObject({
        success: true,
        orderId: lifecycleOrder,
        previousStatus,
        newStatus: targetStatus,
      });
      const audit = await privileged.orderTransitionAudit.findUnique({
        where: { id: response.body.auditReference },
      });
      expect(audit).toMatchObject({
        orderId: lifecycleOrder,
        targetStatus,
        previousStatus,
        newStatus: targetStatus,
        outcome: 'success',
        actorAccountId: managerAccount,
        reason,
      });
    }

    const order = await privileged.order.findUnique({ where: { id: lifecycleOrder } });
    expect(order?.status).toBe('completed');
    const history = await privileged.orderStatusHistory.findMany({
      where: { orderId: lifecycleOrder },
      orderBy: { changedAt: 'asc' },
    });
    expect(history.map((entry) => entry.newStatus)).toEqual([
      'in_progress',
      'shipped',
      'completed',
    ]);

    // completed is terminal: no further mutation is possible.
    await request(server)
      .patch(`/orders/tenant/orders/${lifecycleOrder}/status`)
      .set('authorization', `Bearer ${managerToken}`)
      .send({ targetStatus: 'cancelled', reason: 'Terminal orders cannot be mutated' })
      .expect(409);
  });

  it('rejects cross-tenant transition attempts without mutation', async () => {
    await request(server)
      .patch(`/orders/tenant/orders/${tenantBOrder}/status`)
      .set('authorization', `Bearer ${managerToken}`)
      .send({ targetStatus: 'confirmed', reason: 'Cross tenant mutation must not be possible' })
      .expect(404);
    const order = await privileged.order.findUnique({ where: { id: tenantBOrder } });
    expect(order?.status).toBe('pending');
    const failureAudit = await privileged.orderTransitionAudit.findFirst({
      where: { orderId: tenantBOrder, outcome: 'failure' },
      orderBy: { createdAt: 'desc' },
    });
    expect(failureAudit).toMatchObject({ tenantId: tenantA, failureReason: 'http_404' });
  });
});
