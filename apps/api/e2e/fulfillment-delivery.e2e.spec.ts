import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { AppModule } from '../src/app.module';
import { TokenService } from '../src/infrastructure/token.service';
import { decimalStringToMinorUnits } from '@spareparts/contracts/payments';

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

/** End-to-end tenant fulfillment, shipment, tracking, customer visibility, and inventory allocation tests. */
describe('Fulfillment and delivery E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let prisma: PrismaClient;
  const tokens = new TokenService();

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('DATABASE_URL/SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    prisma = createPrismaClient(adminDatabaseUrl);
    await prisma.$connect();

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    server = app.getHttpServer();
  });

  afterAll(async () => {
    if (app) await app.close();
    await prisma.$disconnect();
  });

  async function tenantToken(tenantId: string) {
    // Permission enforcement requires the token to resolve to a real account
    // holding the act:fulfillment grant; seed the minimal RBAC chain.
    const identityId = ulid();
    const accountId = ulid();
    await prisma.$executeRaw`INSERT INTO "Identity" (id, email, "createdAt", "updatedAt") VALUES (${identityId}, ${'ff-' + identityId + '@example.com'}, now(), now())`;
    await prisma.$executeRaw`INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES (${accountId}, ${identityId}, 'tenant', ${tenantId}, 'active', now(), now())`;
    await prisma.$executeRaw`INSERT INTO "Permission" (code, "scopeCode", action, "createdAt", "updatedAt") VALUES ('act:fulfillment', 'tenant', 'act', now(), now()), ('view:fulfillment', 'tenant', 'view', now(), now()), ('view:orders', 'tenant', 'view', now(), now()) ON CONFLICT DO NOTHING`;
    await prisma.$executeRaw`INSERT INTO "Role" (code, "scopeCode", name, "createdAt", "updatedAt") VALUES ('tenant_operations', 'tenant', 'Operations Manager', now(), now()) ON CONFLICT DO NOTHING`;
    await prisma.$executeRaw`INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode") VALUES (${ulid()}, 'tenant_operations', 'act:fulfillment', 'tenant'), (${ulid()}, 'tenant_operations', 'view:fulfillment', 'tenant'), (${ulid()}, 'tenant_operations', 'view:orders', 'tenant') ON CONFLICT DO NOTHING`;
    await prisma.$executeRaw`INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES (${ulid()}, ${accountId}, 'tenant_operations', ${accountId}, 'fulfillment e2e fixture', now())`;
    return tokens.generateAccessToken({
      identityId,
      accountId,
      scope: 'tenant',
      tenantId,
    });
  }

  async function platformToken() {
    const platformIdentity = ulid();
    const platformAccount = ulid();
    await prisma.$executeRaw`INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES (${platformIdentity}, ${'platform-observer-' + platformIdentity + '@example.com'}, 'active', now(), now())`;
    await prisma.$executeRaw`INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES (${platformAccount}, ${platformIdentity}, 'platform', null, 'active', now(), now())`;
    await prisma.$executeRaw`INSERT INTO "Permission" (code, "scopeCode", action, "createdAt", "updatedAt") VALUES ('view:fulfillment', 'platform', 'view', now(), now()) ON CONFLICT DO NOTHING`;
    await prisma.$executeRaw`INSERT INTO "Role" (code, "scopeCode", name, "createdAt", "updatedAt") VALUES ('platform_auditor', 'platform', 'Platform Auditor', now(), now()) ON CONFLICT DO NOTHING`;
    await prisma.$executeRaw`INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode") VALUES (${ulid()}, 'platform_auditor', 'view:fulfillment', 'platform') ON CONFLICT DO NOTHING`;
    await prisma.$executeRaw`INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES (${ulid()}, ${platformAccount}, 'platform_auditor', ${platformAccount}, 'fulfillment e2e fixture', now())`;
    return tokens.generateAccessToken({
      identityId: platformIdentity,
      accountId: platformAccount,
      scope: 'platform',
    });
  }

  async function ensureProductStatuses() {
    for (const status of [
      { code: 'draft', label: 'Draft', isPublic: false, isOrderable: false, sortOrder: 1 },
      { code: 'published', label: 'Published', isPublic: true, isOrderable: true, sortOrder: 2 },
      { code: 'inactive', label: 'Inactive', isPublic: false, isOrderable: false, sortOrder: 3 },
    ]) {
      await prisma.productStatus.upsert({
        where: { code: status.code },
        create: status,
        update: status,
      });
    }
  }

  async function createEscrowFixture(order: {
    id: string;
    tenantId: string;
    customerId: string;
    currency: string;
    totalAmount: string;
  }) {
    const amountMinor = decimalStringToMinorUnits(order.totalAmount, order.currency);
    const paymentSessionId = ulid();
    const paymentSplitId = ulid();
    const escrowId = ulid();
    await prisma.$transaction(async (tx) => {
      await tx.paymentSession.create({
        data: {
          id: paymentSessionId,
          customerId: order.customerId,
          currency: order.currency,
          totalAmountMinor: BigInt(amountMinor),
          status: 'succeeded',
          provider: 'sandbox',
          idempotencyKey: `pickup-session-${ulid()}`,
          requestFingerprint: 'pickup-receipt-test',
        },
      });
      await tx.paymentSessionOrder.create({
        data: { paymentSessionId, orderId: order.id },
      });
      await tx.paymentSessionSplit.create({
        data: {
          id: paymentSplitId,
          paymentSessionId,
          orderId: order.id,
          tenantId: order.tenantId,
          amountMinor: BigInt(amountMinor),
          currency: order.currency,
        },
      });
      await tx.paymentEscrowControl.create({
        data: {
          id: escrowId,
          paymentSessionId,
          paymentSplitId,
          tenantId: order.tenantId,
          amountMinor: BigInt(amountMinor),
          currency: order.currency,
          status: 'in_escrow',
        },
      });
    });
    return { paymentSessionId, paymentSplitId, escrowId };
  }

  async function createOrderFixture(quantity = 2) {
    await ensureProductStatuses();
    const tenantId = ulid();
    const productId = ulid();
    const variantId = ulid();
    const inventoryId = ulid();
    await prisma.tenant.create({
      data: { id: tenantId, name: `Fulfillment Seller ${tenantId.slice(-4)}` },
    });
    await prisma.product.create({
      data: {
        id: productId,
        tenantId,
        status: 'published',
        slug: `fulfillment-product-${productId.slice(-8).toLowerCase()}`,
        name: 'Fulfillment Product',
        publishedAt: new Date(),
      },
    });
    await prisma.variant.create({
      data: {
        id: variantId,
        productId,
        tenantId,
        sku: `FUL-${variantId.slice(-8)}`,
        name: 'Standard',
        attributes: { price: 100, stock: 10 },
      },
    });
    await prisma.inventoryItem.create({
      data: {
        id: inventoryId,
        tenantId,
        catalogVariantId: variantId,
        onHandQuantity: 10,
        reservedQuantity: 0,
        allocatedQuantity: 0,
        isActive: true,
        isSellable: true,
      },
    });

    const session = await request(server).post('/carts/session').expect(200);
    const cartToken = session.body.sessionToken as string;
    await request(server)
      .put('/carts/lines')
      .set('x-cart-session', cartToken)
      .send({ lines: [{ variantId, quantity }] })
      .expect(200);
    const quote = await request(server)
      .get('/checkout/quote')
      .set('x-cart-session', cartToken)
      .expect(200);
    const checkout = await request(server)
      .post('/checkout')
      .set('x-cart-session', cartToken)
      .set('idempotency-key', `fulfillment-checkout-${ulid()}`)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'mobile_money',
        quoteFingerprint: quote.body.quoteFingerprint,
      })
      .expect(201);
    const orderId = checkout.body.orders[0].id as string;
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: true },
    });
    return { tenantId, inventoryId, cartToken, order, orderItem: order.items[0] };
  }

  it('runs the full tenant fulfillment, shipment, tracking, delivery, customer, and platform lifecycle', async () => {
    const fixture = await createOrderFixture(1);
    const sellerToken = await tenantToken(fixture.tenantId);
    const platform = await platformToken();

    const created = await request(server)
      .post('/fulfillments')
      .set('authorization', `Bearer ${sellerToken}`)
      .send({
        orderId: fixture.order.id,
        items: [{ orderItemId: fixture.orderItem.id, quantity: 1 }],
        reason: 'prepare order',
      });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('created');
    expect(created.body.items).toHaveLength(1);
    expect(created.body.statusHistory[0].toStatus).toBe('created');

    const inventory = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: fixture.inventoryId },
    });
    expect(inventory.reservedQuantity).toBe(0);
    expect(inventory.allocatedQuantity).toBe(1);
    expect(inventory.onHandQuantity).toBe(10);

    for (const status of ['processing', 'packed']) {
      const transitioned = await request(server)
        .patch(`/fulfillments/${created.body.id}/status`)
        .set('authorization', `Bearer ${sellerToken}`)
        .send({ status, reason: `move to ${status}` })
        .expect(200);
      expect(transitioned.body.status).toBe(status);
    }

    const fulfillmentItemId = created.body.items[0].id as string;
    const shipment = await request(server)
      .post('/shipments')
      .set('authorization', `Bearer ${sellerToken}`)
      .send({
        fulfillmentId: created.body.id,
        carrier: 'local-test-carrier',
        trackingNumber: `TRK-${ulid()}`,
        shippingService: 'standard',
        items: [{ fulfillmentItemId, quantity: 1 }],
      })
      .expect(201);
    expect(shipment.body.status).toBe('created');

    await request(server)
      .patch(`/shipments/${shipment.body.id}/status`)
      .set('authorization', `Bearer ${sellerToken}`)
      .send({ status: 'delivered' })
      .expect(409);

    for (const status of ['handed_to_carrier', 'in_transit', 'out_for_delivery']) {
      const transitioned = await request(server)
        .patch(`/shipments/${shipment.body.id}/status`)
        .set('authorization', `Bearer ${sellerToken}`)
        .send({ status })
        .expect(200);
      expect(transitioned.body.status).toBe(status);
    }

    const tracking = await request(server)
      .post(`/shipments/${shipment.body.id}/tracking-events`)
      .set('authorization', `Bearer ${sellerToken}`)
      .send({
        eventType: 'out_for_delivery',
        location: 'Addis Ababa',
        description: 'Courier nearby',
      })
      .expect(201);
    expect(tracking.body.events).toHaveLength(1);
    expect(tracking.body.deliveryConfirmation).toBeUndefined();

    await request(server)
      .post(`/shipments/${shipment.body.id}/delivery-confirmation`)
      .set('authorization', `Bearer ${sellerToken}`)
      .send({ recipientName: 'Customer Test', proofOfDelivery: { method: 'test-signature' } })
      .expect(409);

    await request(server)
      .patch(`/shipments/${shipment.body.id}/status`)
      .set('authorization', `Bearer ${sellerToken}`)
      .send({ status: 'delivered' })
      .expect(200);

    const confirmed = await request(server)
      .post(`/shipments/${shipment.body.id}/delivery-confirmation`)
      .set('authorization', `Bearer ${sellerToken}`)
      .send({ recipientName: 'Customer Test', proofOfDelivery: { method: 'test-signature' } })
      .expect(201);
    expect(confirmed.body.deliveryConfirmation.recipientName).toBe('Customer Test');

    await request(server)
      .post(`/shipments/${shipment.body.id}/delivery-confirmation`)
      .set('authorization', `Bearer ${sellerToken}`)
      .send({ recipientName: 'Rewrite Attempt' })
      .expect(409);

    const customerView = await request(server)
      .get(`/shipments/${shipment.body.id}/tracking`)
      .set('x-cart-session', fixture.cartToken)
      .expect(200);
    expect(customerView.body.events).toHaveLength(1);
    expect(customerView.body.deliveryConfirmation.recipientName).toBe('Customer Test');

    const storedEvent = await prisma.trackingEvent.findFirstOrThrow({
      where: { shipmentId: shipment.body.id },
    });
    await expect(
      prisma.trackingEvent.update({
        where: { id: storedEvent.id },
        data: { description: 'rewrite history' },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.deliveryConfirmation.update({
        where: { shipmentId: shipment.body.id },
        data: { recipientName: 'rewrite confirmation' },
      }),
    ).rejects.toThrow();

    const orderTracking = await request(server)
      .get(`/orders/${fixture.order.id}/tracking`)
      .set('x-cart-session', fixture.cartToken)
      .expect(200);
    expect(orderTracking.body.fulfillments[0]).toEqual(
      expect.objectContaining({ id: created.body.id, method: 'carrier_delivery' }),
    );
    expect(orderTracking.body.shipments[0]).toEqual(
      expect.objectContaining({ id: shipment.body.id, status: 'delivered' }),
    );
    expect(orderTracking.body.shipments[0].deliveryConfirmation.recipientName).toBe(
      'Customer Test',
    );
    expect(orderTracking.body.receiptConfirmation).toBeUndefined();

    const unrelatedSession = await request(server).post('/carts/session').expect(200);
    await request(server)
      .get(`/shipments/${shipment.body.id}/tracking`)
      .set('x-cart-session', unrelatedSession.body.sessionToken)
      .expect(404);

    const platformView = await request(server)
      .get(`/shipments/${shipment.body.id}`)
      .set('authorization', `Bearer ${platform}`)
      .expect(200);
    expect(platformView.body.id).toBe(shipment.body.id);

    const otherTenant = ulid();
    await prisma.tenant.create({
      data: { id: otherTenant, name: `Other ${otherTenant.slice(-4)}` },
    });
    const otherToken = await tenantToken(otherTenant);
    await request(server)
      .get(`/shipments/${shipment.body.id}`)
      .set('authorization', `Bearer ${otherToken}`)
      .expect(404);
    await request(server)
      .post('/fulfillments')
      .set('authorization', `Bearer ${platform}`)
      .send({
        orderId: fixture.order.id,
        items: [{ orderItemId: fixture.orderItem.id, quantity: 1 }],
      })
      .expect(403);
  });

  it('enforces cumulative partial fulfillment bounds and compensates cancelled fulfillment allocations', async () => {
    const fixture = await createOrderFixture(2);
    const sellerToken = await tenantToken(fixture.tenantId);

    const first = await request(server)
      .post('/fulfillments')
      .set('authorization', `Bearer ${sellerToken}`)
      .send({
        orderId: fixture.order.id,
        items: [{ orderItemId: fixture.orderItem.id, quantity: 1 }],
      });
    expect(first.status).toBe(201);
    const second = await request(server)
      .post('/fulfillments')
      .set('authorization', `Bearer ${sellerToken}`)
      .send({
        orderId: fixture.order.id,
        items: [{ orderItemId: fixture.orderItem.id, quantity: 1 }],
      })
      .expect(201);

    await request(server)
      .post('/fulfillments')
      .set('authorization', `Bearer ${sellerToken}`)
      .send({
        orderId: fixture.order.id,
        items: [{ orderItemId: fixture.orderItem.id, quantity: 1 }],
      })
      .expect(409);

    // The merchant order detail projection reports authoritative per-line
    // committed quantities and the order-scoped fulfillment list the creation
    // UI navigates by.
    const committedDetail = await request(server)
      .get(`/orders/tenant/orders/${fixture.order.id}`)
      .set('authorization', `Bearer ${sellerToken}`)
      .expect(200);
    expect(
      committedDetail.body.items.find((line: { id: string }) => line.id === fixture.orderItem.id)
        .fulfilledQuantity,
    ).toBe(2);
    expect(committedDetail.body.fulfillments).toHaveLength(2);
    expect(committedDetail.body.fulfillments[0]).toEqual(
      expect.objectContaining({ method: 'carrier_delivery', status: 'created', itemCount: 1 }),
    );

    let inventory = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: fixture.inventoryId },
    });
    expect(inventory.reservedQuantity).toBe(0);
    expect(inventory.allocatedQuantity).toBe(2);
    const reservation = await prisma.inventoryReservation.findUniqueOrThrow({
      where: { id: fixture.orderItem.inventoryReservationId as string },
    });
    expect(reservation.status).toBe('converted');

    const cancelled = await request(server)
      .patch(`/fulfillments/${second.body.id}/status`)
      .set('authorization', `Bearer ${sellerToken}`)
      .send({ status: 'cancelled', reason: 'cannot prepare second parcel' })
      .expect(200);
    expect(cancelled.body.status).toBe('cancelled');
    expect(cancelled.body.statusHistory.at(-1).fromStatus).toBe('created');
    expect(cancelled.body.statusHistory.at(-1).toStatus).toBe('cancelled');

    inventory = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: fixture.inventoryId },
    });
    expect(inventory.reservedQuantity).toBe(1);
    expect(inventory.allocatedQuantity).toBe(1);
    expect(
      (await prisma.inventoryReservation.findUniqueOrThrow({ where: { id: reservation.id } }))
        .status,
    ).toBe('active');
    expect(
      await prisma.inventoryAllocation.count({
        where: { referenceId: second.body.items[0].id, reversedAt: null },
      }),
    ).toBe(0);

    // Cancelling one fulfillment releases its line quantity back into the
    // merchant-visible fulfillable remainder; cancelled rows remain visible.
    const compensatedDetail = await request(server)
      .get(`/orders/tenant/orders/${fixture.order.id}`)
      .set('authorization', `Bearer ${sellerToken}`)
      .expect(200);
    expect(
      compensatedDetail.body.items.find((line: { id: string }) => line.id === fixture.orderItem.id)
        .fulfilledQuantity,
    ).toBe(1);
    expect(compensatedDetail.body.fulfillments).toHaveLength(2);
    expect(
      compensatedDetail.body.fulfillments.some(
        (row: { status: string }) => row.status === 'cancelled',
      ),
    ).toBe(true);

    const replacement = await request(server)
      .post('/fulfillments')
      .set('authorization', `Bearer ${sellerToken}`)
      .send({
        orderId: fixture.order.id,
        items: [{ orderItemId: fixture.orderItem.id, quantity: 1 }],
      })
      .expect(201);
    expect(replacement.body.id).not.toBe(first.body.id);
  });

  it('supports in-store pickup and releases escrow only after tenant handover plus buyer confirmation', async () => {
    const fixture = await createOrderFixture(1);
    const sellerToken = await tenantToken(fixture.tenantId);

    const created = await request(server)
      .post('/fulfillments')
      .set('authorization', `Bearer ${sellerToken}`)
      .send({
        orderId: fixture.order.id,
        method: 'in_store_pickup',
        items: [{ orderItemId: fixture.orderItem.id, quantity: 1 }],
      })
      .expect(201);
    expect(created.body.method).toBe('in_store_pickup');

    for (const status of ['processing', 'packed']) {
      await request(server)
        .patch(`/fulfillments/${created.body.id}/status`)
        .set('authorization', `Bearer ${sellerToken}`)
        .send({ status })
        .expect(200);
    }

    await request(server)
      .patch(`/fulfillments/${created.body.id}/status`)
      .set('authorization', `Bearer ${sellerToken}`)
      .send({ status: 'dispatched' })
      .expect(409);
    await request(server)
      .post('/shipments')
      .set('authorization', `Bearer ${sellerToken}`)
      .send({
        fulfillmentId: created.body.id,
        carrier: 'not-needed-for-pickup',
        items: [{ fulfillmentItemId: created.body.items[0].id, quantity: 1 }],
      })
      .expect(409);

    await request(server)
      .post(`/orders/${fixture.order.id}/receipt-confirmation`)
      .set('x-cart-session', fixture.cartToken)
      .send({ note: 'early confirmation attempt' })
      .expect(409);

    for (const status of ['ready_for_pickup', 'completed']) {
      const transitioned = await request(server)
        .patch(`/fulfillments/${created.body.id}/status`)
        .set('authorization', `Bearer ${sellerToken}`)
        .send({ status });
      expect(transitioned.status).toBe(200);
      expect(transitioned.body.status).toBe(status);
    }

    const escrowFixture = await createEscrowFixture(fixture.order);
    const confirmed = await request(server)
      .post(`/orders/${fixture.order.id}/receipt-confirmation`)
      .set('x-cart-session', fixture.cartToken)
      .send({ note: 'picked up at the store' })
      .expect(201);
    expect(confirmed.body.confirmation.orderId).toBe(fixture.order.id);
    expect(confirmed.body.idempotentReplay).toBe(false);
    expect(confirmed.body.escrowRelease).toEqual({
      status: 'released',
      escrowId: escrowFixture.escrowId,
    });

    const escrow = await prisma.paymentEscrowControl.findUniqueOrThrow({
      where: { id: escrowFixture.escrowId },
    });
    expect(escrow.status).toBe('released');
    expect(escrow.resolution).toBe('released_to_tenant');
    expect(escrow.resolutionReason).toBe('fulfillment_completed');

    const replay = await request(server)
      .post(`/orders/${fixture.order.id}/receipt-confirmation`)
      .set('x-cart-session', fixture.cartToken)
      .send({})
      .expect(201);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body.escrowRelease.status).toBe('already_released');

    const customerReceipt = await request(server)
      .get(`/orders/${fixture.order.id}/receipt-confirmation`)
      .set('x-cart-session', fixture.cartToken)
      .expect(200);
    expect(customerReceipt.body.orderId).toBe(fixture.order.id);

    const tenantReceipt = await request(server)
      .get(`/orders/${fixture.order.id}/receipt-confirmation`)
      .set('authorization', `Bearer ${sellerToken}`)
      .expect(200);
    expect(tenantReceipt.body.id).toBe(customerReceipt.body.id);

    const pickupTracking = await request(server)
      .get(`/orders/${fixture.order.id}/tracking`)
      .set('x-cart-session', fixture.cartToken)
      .expect(200);
    expect(pickupTracking.body.fulfillments[0]).toEqual(
      expect.objectContaining({ method: 'in_store_pickup', status: 'completed' }),
    );
    expect(pickupTracking.body.shipments).toEqual([]);
    expect(pickupTracking.body.receiptConfirmation.orderId).toBe(fixture.order.id);

    const confirmation = await prisma.buyerReceiptConfirmation.findUniqueOrThrow({
      where: { orderId: fixture.order.id },
    });
    await expect(
      prisma.buyerReceiptConfirmation.update({
        where: { id: confirmation.id },
        data: { note: 'rewrite confirmation' },
      }),
    ).rejects.toThrow();
  });

  it('consumes stock permanently when a carrier fulfillment completes, exactly once', async () => {
    const fixture = await createOrderFixture(2);
    const sellerToken = await tenantToken(fixture.tenantId);

    const created = await request(server)
      .post('/fulfillments')
      .set('authorization', `Bearer ${sellerToken}`)
      .send({
        orderId: fixture.order.id,
        items: [{ orderItemId: fixture.orderItem.id, quantity: 2 }],
        reason: 'prepare order',
      })
      .expect(201);

    const before = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: fixture.inventoryId },
    });
    expect(before.onHandQuantity).toBe(10);
    expect(before.allocatedQuantity).toBe(2);
    expect(before.reservedQuantity).toBe(0);

    for (const status of ['processing', 'packed', 'dispatched', 'completed']) {
      await request(server)
        .patch(`/fulfillments/${created.body.id}/status`)
        .set('authorization', `Bearer ${sellerToken}`)
        .send({ status, reason: `move to ${status}` })
        .expect(200);
    }

    // Physical outflow at completion: on-hand and allocated both decrease by
    // the fulfilled quantity; nothing remains reserved or allocated.
    const after = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: fixture.inventoryId },
    });
    expect(after.onHandQuantity).toBe(8);
    expect(after.allocatedQuantity).toBe(0);
    expect(after.reservedQuantity).toBe(0);

    // Allocation rows are marked consumed, never reversed.
    const allocations = await prisma.inventoryAllocation.findMany({
      where: { tenantId: fixture.tenantId },
    });
    expect(allocations.length).toBeGreaterThan(0);
    for (const allocation of allocations) {
      expect(allocation.consumedAt).not.toBeNull();
      expect(allocation.reversedAt).toBeNull();
    }

    // The outflow is auditable through stock movements.
    const consumptionMovements = await prisma.stockMovement.findMany({
      where: { tenantId: fixture.tenantId, movementType: 'decrease' },
    });
    expect(consumptionMovements).toHaveLength(1);
    expect(consumptionMovements[0]?.quantity).toBe(2);

    // Completion is terminal — no second consumption is possible.
    await request(server)
      .patch(`/fulfillments/${created.body.id}/status`)
      .set('authorization', `Bearer ${sellerToken}`)
      .send({ status: 'completed', reason: 'repeat attempt' })
      .expect(409);
    const final = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: fixture.inventoryId },
    });
    expect(final.onHandQuantity).toBe(8);
  });

  it('consumes stock when an in-store pickup fulfillment completes', async () => {
    const fixture = await createOrderFixture(1);
    const sellerToken = await tenantToken(fixture.tenantId);

    const created = await request(server)
      .post('/fulfillments')
      .set('authorization', `Bearer ${sellerToken}`)
      .send({
        orderId: fixture.order.id,
        method: 'in_store_pickup',
        items: [{ orderItemId: fixture.orderItem.id, quantity: 1 }],
        reason: 'prepare pickup',
      })
      .expect(201);

    for (const status of ['processing', 'packed', 'ready_for_pickup', 'completed']) {
      await request(server)
        .patch(`/fulfillments/${created.body.id}/status`)
        .set('authorization', `Bearer ${sellerToken}`)
        .send({ status, reason: `move to ${status}` })
        .expect(200);
    }

    const inventory = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: fixture.inventoryId },
    });
    expect(inventory.onHandQuantity).toBe(9);
    expect(inventory.allocatedQuantity).toBe(0);
    expect(inventory.reservedQuantity).toBe(0);
  });

  it('cancelled fulfillment before completion never consumes stock', async () => {
    const fixture = await createOrderFixture(1);
    const sellerToken = await tenantToken(fixture.tenantId);

    const created = await request(server)
      .post('/fulfillments')
      .set('authorization', `Bearer ${sellerToken}`)
      .send({
        orderId: fixture.order.id,
        items: [{ orderItemId: fixture.orderItem.id, quantity: 1 }],
        reason: 'prepare order',
      })
      .expect(201);

    await request(server)
      .patch(`/fulfillments/${created.body.id}/status`)
      .set('authorization', `Bearer ${sellerToken}`)
      .send({ status: 'cancelled', reason: 'customer withdrew' })
      .expect(200);

    const inventory = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: fixture.inventoryId },
    });
    expect(inventory.onHandQuantity).toBe(10);
    expect(inventory.allocatedQuantity).toBe(0);
    expect(inventory.reservedQuantity).toBe(1);
    expect(
      await prisma.stockMovement.count({
        where: { tenantId: fixture.tenantId, movementType: 'decrease' },
      }),
    ).toBe(0);
  });
});
