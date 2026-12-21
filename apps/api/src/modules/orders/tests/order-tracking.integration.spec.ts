/**
 * Customer order tracking read-truth integration tests over real HTTP,
 * PostgreSQL, the restricted application role, and RLS.
 *
 * Proves:
 * - guest possession tokens read only their own orders (detail and list);
 * - customer credentials read only their own orders;
 * - responses carry authoritative lifecycle truth (status-history-derived
 *   milestones, customer-safe history entries, coverage projection) without
 *   leaking actor references or tenant-internal reasons.
 */
import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { generateULID } from '@spareparts/contracts';
import { OrdersModule } from '../orders.module';
import { FulfillmentModule } from '../../fulfillment/fulfillment.module';
import { CartsModule } from '../../carts/carts.module';
import { RedisModule } from '../../../redis/redis.module';
import { ApiExceptionFilter } from '../../../http/api-exception.filter';
import { AuthContextManager } from '../../../prisma/auth-context.extension';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://test_spareparts:test_spareparts@localhost:5433/test_spareparts';
const ADMIN_DATABASE_URL =
  process.env.SEED_DATABASE_URL ||
  (process.env.DATABASE_URL
    ? process.env.DATABASE_URL.replace(
        /\/[^/?]+(\?.*)?$/,
        `/${new URL(process.env.TEST_DATABASE_URL ?? 'postgresql://x:x@localhost/test_spareparts').pathname.slice(1)}`,
      )
    : 'postgresql://spareparts:spareparts@localhost:5433/test_spareparts');

process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.REDIS_DB = process.env.REDIS_TEST_DB || '15';
delete process.env.CUSTOMER_AUTH_COOKIE_SECURE;
delete process.env.CUSTOMER_AUTH_COOKIE_SAMESITE;

const RUN = Date.now();
const PASSWORD = 'Str0ng!Password';

describe('Customer order tracking reads (real HTTP + RLS)', () => {
  let app: INestApplication;
  let admin: PrismaClient;
  let tenantId: string;

  async function createGuestSession() {
    const res = await request(app.getHttpServer()).post('/carts/session').send({});
    expect(res.status).toBe(200);
    expect(res.body.type).toBe('guest');
    const token = res.body.sessionToken as string;
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const row = await admin.guestSession.findUniqueOrThrow({ where: { tokenHash } });
    return { token, guestCustomerId: row.customerId };
  }

  async function registerCustomer(label: string) {
    const email = `${label}-${RUN}-${generateULID().toLowerCase()}@example.com`;
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password: PASSWORD, scopeCode: 'customer' });
    expect(res.status).toBe(201);
    return {
      email,
      token: res.body.accessToken as string,
      accountId: res.body.user.accountId as string,
    };
  }

  async function registerCookieCustomer(label: string) {
    const email = `${label}-${RUN}-${generateULID().toLowerCase()}@example.com`;
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password: PASSWORD, scopeCode: 'customer', credentialTransport: 'cookie' });
    expect(res.status).toBe(201);
    const header = res.headers['set-cookie'];
    const entries = Array.isArray(header) ? header : [header];
    const access = entries
      .map((entry) => entry.split(';')[0])
      .find((pair) => pair?.startsWith('spareparts_customer_access='));
    expect(access).toBeTruthy();
    return {
      email,
      accessCookie: access as string,
      accountId: res.body.user.accountId as string,
    };
  }

  async function createLogisticsFixture(params: { orderId: string }) {
    const fulfillmentId = generateULID();
    const shipmentId = generateULID();
    // Lifecycle guards enforce lawful initial states and transitions, so
    // fixtures walk the real state machine instead of fabricating states.
    await admin.fulfillment.create({
      data: {
        id: fulfillmentId,
        tenantId,
        orderId: params.orderId,
        fulfillmentMethod: 'carrier_delivery',
        status: 'created',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    for (const status of ['processing', 'packed', 'dispatched']) {
      await admin.fulfillment.update({ where: { id: fulfillmentId }, data: { status } });
    }
    await admin.shipment.create({
      data: {
        id: shipmentId,
        tenantId,
        fulfillmentId,
        carrier: 'EthioPost',
        trackingNumber: 'ET123456',
        status: 'created',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    for (const status of ['handed_to_carrier', 'in_transit']) {
      await admin.shipment.update({ where: { id: shipmentId }, data: { status } });
    }
    await admin.trackingEvent.create({
      data: {
        id: generateULID(),
        shipmentId,
        eventType: 'in_transit',
        eventTime: new Date('2026-01-05T14:00:00.000Z'),
        location: 'Addis Ababa',
        recordedAt: new Date('2026-01-05T14:02:00.000Z'),
      },
    });
    return { fulfillmentId, shipmentId };
  }

  async function createUlidOrder(customerId: string) {
    const id = generateULID();
    const createdAt = new Date('2026-01-04T10:00:00.000Z');
    await admin.order.create({
      data: {
        id,
        customerId,
        tenantId,
        status: 'confirmed',
        currency: 'ETB',
        subtotalAmount: '100.00',
        taxAmount: '15.00',
        shippingAmount: '0.00',
        totalAmount: '115.00',
        shippingAddress: { city: 'Addis Ababa', street: 'shipping street' },
        billingAddress: { city: 'Addis Ababa', street: 'billing street' },
        totalItems: 1,
        metadata: {},
        createdAt,
        updatedAt: createdAt,
      },
    });
    await admin.orderItem.create({
      data: {
        id: generateULID(),
        orderId: id,
        customerId,
        tenantId,
        catalogVariantId: `variant_${generateULID()}`,
        quantity: 1,
        unitPrice: '100.00',
        totalPrice: '100.00',
        productName: 'Tracked product',
        variantName: 'Tracked variant',
        variantAttributes: {},
        pricingMetadata: {},
        createdAt,
      },
    });
    return { id };
  }

  async function createOrder(params: {
    customerId: string;
    history?: { status: string; changedAt: Date }[];
    withCoverage?: boolean;
  }) {
    const id = `order_${generateULID()}`;
    const createdAt = new Date('2026-01-04T10:00:00.000Z');
    await admin.order.create({
      data: {
        id,
        customerId: params.customerId,
        tenantId,
        status: params.history?.length
          ? (params.history[params.history.length - 1]?.status ?? 'pending')
          : 'pending',
        currency: 'ETB',
        subtotalAmount: '100.00',
        taxAmount: '15.00',
        shippingAmount: '0.00',
        totalAmount: '115.00',
        shippingAddress: { city: 'Addis Ababa', street: 'shipping street' },
        billingAddress: { city: 'Addis Ababa', street: 'billing street' },
        totalItems: 1,
        metadata: { contactEmail: 'buyer@example.com' },
        createdAt,
        updatedAt: createdAt,
      },
    });
    await admin.orderItem.create({
      data: {
        id: `oi_${generateULID()}`,
        orderId: id,
        customerId: params.customerId,
        tenantId,
        catalogVariantId: `variant_${generateULID()}`,
        quantity: 2,
        unitPrice: '50.00',
        totalPrice: '100.00',
        productName: 'Tracked product',
        variantName: 'Tracked variant',
        variantAttributes: {},
        pricingMetadata: {},
        createdAt,
      },
    });
    await admin.orderStatusHistory.create({
      data: {
        id: `osh_${generateULID()}`,
        orderId: id,
        tenantId,
        previousStatus: null,
        newStatus: 'pending',
        changedBy: 'system',
        actorType: 'system',
        reason: 'Order created from cart',
        changedAt: createdAt,
      },
    });
    for (const entry of params.history ?? []) {
      await admin.orderStatusHistory.create({
        data: {
          id: `osh_${generateULID()}`,
          orderId: id,
          tenantId,
          previousStatus: 'pending',
          newStatus: entry.status,
          changedBy: 'tenant-internal-account-reference',
          actorType: 'tenant',
          reason: 'tenant internal note not for customers',
          changedAt: entry.changedAt,
        },
      });
    }
    if (params.withCoverage) {
      await admin.paymentCoverageProjection.create({
        data: {
          orderId: id,
          tenantId,
          customerId: params.customerId,
          currency: 'ETB',
          amountDueMinor: BigInt(11500),
          amountCoveredMinor: BigInt(5000),
          coverageStatus: 'partial',
          contributingPaymentIds: [],
          evaluatedAt: new Date('2026-01-04T11:00:00.000Z'),
        },
      });
    }
    return { id, createdAt };
  }

  beforeAll(async () => {
    admin = createPrismaClient(ADMIN_DATABASE_URL);
    await admin.$connect();

    const moduleRef = await Test.createTestingModule({
      imports: [OrdersModule, CartsModule, RedisModule, FulfillmentModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();

    await admin.orderStatus.createMany({
      data: [
        {
          code: 'pending',
          label: 'Pending',
          isModifiable: true,
          isTerminal: false,
          allowsAddressUpdates: true,
        },
        {
          code: 'confirmed',
          label: 'Confirmed',
          isModifiable: true,
          isTerminal: false,
          allowsAddressUpdates: false,
        },
        {
          code: 'shipped',
          label: 'Shipped',
          isModifiable: true,
          isTerminal: false,
          allowsAddressUpdates: false,
        },
      ],
      skipDuplicates: true,
    });

    tenantId = `tenant_${generateULID()}`;
    await admin.tenant.create({
      data: { id: tenantId, name: 'Tracking Tenant', createdAt: new Date(), updatedAt: new Date() },
    });
  });

  afterAll(async () => {
    await app?.close();
    await admin?.$disconnect();
    AuthContextManager.clearContext();
  });

  it('lets a guest read its own order with lifecycle, history, and coverage truth', async () => {
    const guest = await createGuestSession();
    const confirmedAt = new Date('2026-01-04T12:00:00.000Z');
    const shippedAt = new Date('2026-01-05T09:30:00.000Z');
    const order = await createOrder({
      customerId: guest.guestCustomerId,
      withCoverage: true,
      history: [
        { status: 'confirmed', changedAt: confirmedAt },
        { status: 'shipped', changedAt: shippedAt },
      ],
    });

    const res = await request(app.getHttpServer())
      .get(`/orders/${order.id}`)
      .set('x-cart-session', guest.token);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(order.id);
    expect(res.body.customerId).toBe(guest.guestCustomerId);
    expect(res.body.totalItems).toBe(2);
    expect(res.body.lineCount).toBe(1);

    // Milestone timestamps derive from append-only status history.
    expect(res.body.timestamps.confirmedAt).toBe(confirmedAt.toISOString());
    expect(res.body.timestamps.shippedAt).toBe(shippedAt.toISOString());
    expect(res.body.timestamps.createdAt).toBe(order.createdAt.toISOString());

    // Customer-safe history: status and time only, chronological, with no
    // actor references or tenant-internal reasons.
    expect(Array.isArray(res.body.statusHistory)).toBe(true);
    expect(res.body.statusHistory.length).toBe(3);
    expect(res.body.statusHistory.map((entry: { status: string }) => entry.status)).toEqual([
      'pending',
      'confirmed',
      'shipped',
    ]);
    for (const entry of res.body.statusHistory) {
      expect(Object.keys(entry).sort()).toEqual(['changedAt', 'status']);
    }

    // Coverage projection answers only financial coverage.
    expect(res.body.paymentCoverage).toMatchObject({
      coverageStatus: 'partial',
      amountDueMinor: 11500,
      amountCoveredMinor: 5000,
      currency: 'ETB',
    });
    expect(res.body.paymentCoverage.contributingPaymentIds).toBeUndefined();
  });

  it('omits coverage and optional milestones honestly when no facts exist', async () => {
    const guest = await createGuestSession();
    const order = await createOrder({ customerId: guest.guestCustomerId });

    const res = await request(app.getHttpServer())
      .get(`/orders/${order.id}`)
      .set('x-cart-session', guest.token);

    expect(res.status).toBe(200);
    expect(res.body.paymentCoverage).toBeUndefined();
    expect(res.body.timestamps.confirmedAt).toBeUndefined();
    expect(res.body.timestamps.shippedAt).toBeUndefined();
    expect(res.body.timestamps.cancelledAt).toBeUndefined();
    expect(res.body.statusHistory.map((entry: { status: string }) => entry.status)).toEqual([
      'pending',
    ]);
  });

  it('denies one guest possession of another guest order', async () => {
    const owner = await createGuestSession();
    const intruder = await createGuestSession();
    const order = await createOrder({ customerId: owner.guestCustomerId });

    const res = await request(app.getHttpServer())
      .get(`/orders/${order.id}`)
      .set('x-cart-session', intruder.token);

    expect(res.status).toBe(404);
  });

  it('denies guest possession of an account customer order', async () => {
    const customer = await registerCustomer('tracking-owner');
    const guest = await createGuestSession();
    const order = await createOrder({ customerId: customer.accountId });

    const guestRead = await request(app.getHttpServer())
      .get(`/orders/${order.id}`)
      .set('x-cart-session', guest.token);
    expect(guestRead.status).toBe(404);

    const ownRead = await request(app.getHttpServer())
      .get(`/orders/${order.id}`)
      .set('Authorization', `Bearer ${customer.token}`);
    expect(ownRead.status).toBe(200);
    expect(ownRead.body.id).toBe(order.id);
  });

  it('denies one customer reading another customer order', async () => {
    const owner = await registerCustomer('tracking-a');
    const intruder = await registerCustomer('tracking-b');
    const order = await createOrder({ customerId: owner.accountId });

    const res = await request(app.getHttpServer())
      .get(`/orders/${order.id}`)
      .set('Authorization', `Bearer ${intruder.token}`);
    expect(res.status).toBe(404);
  });

  it('requires a credential or possession token for order reads', async () => {
    const guest = await createGuestSession();
    const order = await createOrder({ customerId: guest.guestCustomerId });

    const res = await request(app.getHttpServer()).get(`/orders/${order.id}`);
    expect(res.status).toBe(401);

    const listRes = await request(app.getHttpServer()).get('/orders');
    expect(listRes.status).toBe(401);
  });

  it('lists only the orders belonging to the calling guest or customer', async () => {
    const guest = await createGuestSession();
    const other = await createGuestSession();
    const mine = await createOrder({ customerId: guest.guestCustomerId });
    await createOrder({ customerId: other.guestCustomerId });

    const res = await request(app.getHttpServer())
      .get('/orders')
      .set('x-cart-session', guest.token);

    expect(res.status).toBe(200);
    const ids = res.body.orders.map((order: { id: string }) => order.id);
    expect(ids).toContain(mine.id);
    expect(ids.length).toBe(1);
    expect(res.body.orders[0].totalItems).toBe(2);
    expect(res.body.orders[0].lineCount).toBe(1);
    expect(res.body.orders[0].statusHistory[0].status).toBe('pending');
  });

  it('rejects guest possession tokens on tenant order surfaces', async () => {
    const guest = await createGuestSession();
    const res = await request(app.getHttpServer())
      .get('/orders/tenant/orders')
      .set('x-cart-session', guest.token);
    expect(res.status).toBe(401);
  });

  it('serves order tracking to the owning guest with shipment and event evidence', async () => {
    const guest = await createGuestSession();
    const order = await createUlidOrder(guest.guestCustomerId);
    const fixture = await createLogisticsFixture({ orderId: order.id });

    const res = await request(app.getHttpServer())
      .get(`/orders/${order.id}/tracking`)
      .set('x-cart-session', guest.token);

    expect(res.status).toBe(200);
    expect(res.body.orderId).toBe(order.id);
    expect(res.body.fulfillments).toHaveLength(1);
    expect(res.body.fulfillments[0].status).toBe('dispatched');
    expect(res.body.shipments).toHaveLength(1);
    expect(res.body.shipments[0].id).toBe(fixture.shipmentId);
    expect(res.body.shipments[0].carrier).toBe('EthioPost');
    expect(res.body.shipments[0].trackingNumber).toBe('ET123456');
    expect(res.body.shipments[0].events).toHaveLength(1);
    expect(res.body.shipments[0].events[0].eventType).toBe('in_transit');
  });

  it('denies order tracking to a different guest', async () => {
    const owner = await createGuestSession();
    const intruder = await createGuestSession();
    const order = await createUlidOrder(owner.guestCustomerId);
    await createLogisticsFixture({ orderId: order.id });

    const res = await request(app.getHttpServer())
      .get(`/orders/${order.id}/tracking`)
      .set('x-cart-session', intruder.token);

    expect(res.status).toBe(404);
  });

  it('serves order tracking through the customer cookie transport', async () => {
    const customer = await registerCookieCustomer('tracking-cookie');
    const order = await createUlidOrder(customer.accountId);
    await createLogisticsFixture({ orderId: order.id });

    const res = await request(app.getHttpServer())
      .get(`/orders/${order.id}/tracking`)
      .set('Cookie', customer.accessCookie);

    expect(res.status).toBe(200);
    expect(res.body.orderId).toBe(order.id);
    expect(res.body.shipments).toHaveLength(1);
  });

  it('requires a credential for order tracking reads', async () => {
    const guest = await createGuestSession();
    const order = await createUlidOrder(guest.guestCustomerId);
    const res = await request(app.getHttpServer()).get(`/orders/${order.id}/tracking`);
    expect(res.status).toBe(401);
  });
});
