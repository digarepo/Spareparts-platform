import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import request from 'supertest';
import { INestApplication } from '@nestjs/common';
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

const originalDriver = process.env.PAYMENT_PROVIDER_DRIVER;

function disablePayments() {
  process.env.PAYMENT_PROVIDER_DRIVER = 'disabled';
}

/**
 * Disabled-mode HTTP boundary: `PAYMENT_PROVIDER_DRIVER=disabled` fails every
 * online payment operation closed while capability discovery, cash on
 * delivery checkout and all non-payment surfaces keep working.
 */
describe('Payments disabled mode E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let prisma: PrismaClient;
  let guestToken: string;
  let customerToken: string;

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

    const session = await request(server).post('/carts/session').expect(200);
    guestToken = session.body.sessionToken as string;
    customerToken = await new TokenService().generateAccessToken({
      identityId: ulid(),
      accountId: ulid(),
      scope: 'customer',
    });
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
    if (originalDriver === undefined) delete process.env.PAYMENT_PROVIDER_DRIVER;
    else process.env.PAYMENT_PROVIDER_DRIVER = originalDriver;
  });

  afterEach(() => {
    if (originalDriver === undefined) delete process.env.PAYMENT_PROVIDER_DRIVER;
    else process.env.PAYMENT_PROVIDER_DRIVER = originalDriver;
    delete process.env.CHAPA_PRIVATE_KEY;
    delete process.env.CHAPA_WEBHOOK_SECRET;
    delete process.env.CHAPA_ENVIRONMENT;
  });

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

  async function createCartFixture() {
    await ensureProductStatuses();
    const tenantId = ulid();
    const productId = ulid();
    const variantId = ulid();
    await prisma.tenant.create({
      data: { id: tenantId, name: `Disabled Pay ${tenantId.slice(-6)}` },
    });
    await prisma.product.create({
      data: {
        id: productId,
        tenantId,
        status: 'published',
        slug: `disabled-pay-${productId.slice(-8).toLowerCase()}`,
        name: 'Disabled-mode Brake Pads',
        description: 'Disabled-mode fixture',
        publishedAt: new Date(),
      },
    });
    await prisma.variant.create({
      data: {
        id: variantId,
        productId,
        tenantId,
        sku: `DPAY-${variantId.slice(-8)}`,
        name: 'Standard',
        attributes: { price: 250, stock: 5 },
      },
    });
    await prisma.inventoryItem.create({
      data: {
        id: ulid(),
        tenantId,
        catalogVariantId: variantId,
        onHandQuantity: 5,
        reservedQuantity: 0,
        allocatedQuantity: 0,
        isActive: true,
        isSellable: true,
      },
    });
    const session = await request(server).post('/carts/session').expect(200);
    const token = session.body.sessionToken as string;
    await request(server)
      .put('/carts/lines')
      .set('x-cart-session', token)
      .send({ lines: [{ variantId, quantity: 1 }] })
      .expect(200);
    return { token, tenantId };
  }

  it('reports provider methods to guest and authenticated customers', async () => {
    for (const token of [guestToken, customerToken]) {
      const headers =
        token === guestToken ? { 'x-cart-session': token } : { authorization: `Bearer ${token}` };
      const response = await request(server).get('/payments/methods').set(headers).expect(200);
      expect(response.body.methods).toEqual(['mobile_money', 'card', 'bank_transfer']);
    }
  });

  it('rejects capability reads without a customer or guest context', async () => {
    await request(server).get('/payments/methods').expect(401);
  });

  it('returns an empty online method list while disabled for guest and customer', async () => {
    disablePayments();
    for (const token of [guestToken, customerToken]) {
      const headers =
        token === guestToken ? { 'x-cart-session': token } : { authorization: `Bearer ${token}` };
      const response = await request(server).get('/payments/methods').set(headers).expect(200);
      expect(response.body).toEqual({ methods: [] });
    }
  });

  it('rejects initiation, sessions and provider webhooks while disabled', async () => {
    disablePayments();
    const orderId = ulid();
    const tenantId = ulid();
    const intentKey = `disabled-intent-${ulid()}`;
    const sessionKey = `disabled-session-${ulid()}`;
    await request(server)
      .post('/payments/intents')
      .set('x-cart-session', guestToken)
      .set('idempotency-key', intentKey)
      .send({
        orderId,
        tenantId,
        method: 'mobile_money',
        idempotencyKey: intentKey,
      })
      .expect(503);
    await request(server)
      .post('/payments/sessions')
      .set('x-cart-session', guestToken)
      .set('idempotency-key', sessionKey)
      .send({
        orderIds: [orderId],
        method: 'mobile_money',
        idempotencyKey: sessionKey,
      })
      .expect(503);
    for (const path of [
      '/payments/webhook',
      '/payments/webhook/chapa',
      '/payments/webhook/disabled',
    ]) {
      await request(server)
        .post(path)
        .set('x-payment-signature', 'deadbeef')
        .send({
          providerEventId: 'evt',
          eventType: 'provider.unsupported',
          occurredAt: new Date().toISOString(),
          payload: {},
        })
        .expect(503);
    }
  });

  it('rejects a named provider while disabled even with valid credentials retained', async () => {
    disablePayments();
    process.env.CHAPA_ENVIRONMENT = 'test';
    process.env.CHAPA_PRIVATE_KEY = 'CHAPA_TEST_PRIV_retained_valid';
    process.env.CHAPA_WEBHOOK_SECRET = 'retained-webhook-secret';
    const intentKey = `disabled-chapa-${ulid()}`;
    await request(server)
      .post('/payments/intents')
      .set('x-cart-session', guestToken)
      .set('idempotency-key', intentKey)
      .send({
        orderId: ulid(),
        tenantId: ulid(),
        method: 'mobile_money',
        provider: 'chapa',
        idempotencyKey: intentKey,
      })
      .expect(503);
  });

  it('completes guest cash-on-delivery checkout while disabled', async () => {
    disablePayments();
    const fixture = await createCartFixture();
    const quote = await request(server)
      .get('/checkout/quote')
      .set('x-cart-session', fixture.token)
      .expect(200);
    const response = await request(server)
      .post('/checkout')
      .set('x-cart-session', fixture.token)
      .set('idempotency-key', `disabled-cod-${ulid()}`)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: quote.body.quoteFingerprint,
      })
      .expect(201);
    expect(response.body.orders).toHaveLength(1);
  });

  it('rejects online payment method selections at order creation while disabled', async () => {
    disablePayments();
    const viaMethodId = await createCartFixture();
    const methodQuote = await request(server)
      .get('/checkout/quote')
      .set('x-cart-session', viaMethodId.token)
      .expect(200);
    await request(server)
      .post('/checkout')
      .set('x-cart-session', viaMethodId.token)
      .set('idempotency-key', `disabled-online-${ulid()}`)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'mobile_money',
        quoteFingerprint: methodQuote.body.quoteFingerprint,
      })
      .expect(400);
    const viaMetadata = await createCartFixture();
    const metadataQuote = await request(server)
      .get('/checkout/quote')
      .set('x-cart-session', viaMetadata.token)
      .expect(200);
    await request(server)
      .post('/checkout')
      .set('x-cart-session', viaMetadata.token)
      .set('idempotency-key', `disabled-meta-${ulid()}`)
      .send({
        shippingAddress: address,
        billingAddress: address,
        metadata: { paymentMethod: 'bank_transfer' },
        quoteFingerprint: metadataQuote.body.quoteFingerprint,
      })
      .expect(400);
  });
});
