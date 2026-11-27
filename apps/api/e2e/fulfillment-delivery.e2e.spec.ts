import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { AppModule } from '../src/app.module';
import { TokenService } from '../src/infrastructure/token.service';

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
    return tokens.generateAccessToken({
      identityId: ulid(),
      accountId: ulid(),
      scope: 'tenant',
      tenantId,
    });
  }

  async function platformToken() {
    return tokens.generateAccessToken({ identityId: ulid(), accountId: ulid(), scope: 'platform' });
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
    const checkout = await request(server)
      .post('/checkout')
      .set('x-cart-session', cartToken)
      .set('idempotency-key', `fulfillment-checkout-${ulid()}`)
      .send({ shippingAddress: address, billingAddress: address, paymentMethodId: 'mobile_money' })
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
});
