import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { AppModule } from '../src/app.module';
import { SandboxPaymentProvider } from '../src/modules/payments/providers/sandbox-payment.provider';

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

const TEST_WEBHOOK_SECRET = 'test-payment-webhook-secret';
process.env.PAYMENT_WEBHOOK_SECRET ||= TEST_WEBHOOK_SECRET;

function webhookSignature(payload: unknown): string {
  return new SandboxPaymentProvider().signWebhookPayload(payload, TEST_WEBHOOK_SECRET);
}

/**
 * Payment integration coverage over the real HTTP surface.
 *
 * Proves obligation-scoped initiation, idempotent replay, sandbox client
 * instructions, append-only webhook ingestion, success/failure transitions,
 * late-event protection, and retry-after-failure without order mutation.
 */
describe('Payments E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let prisma: PrismaClient;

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
    await app.close();
    await prisma.$disconnect();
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

  async function createPaidOrderFixture(price = 250, stock = 5) {
    await ensureProductStatuses();
    const tenantId = ulid();
    const productId = ulid();
    const variantId = ulid();
    const inventoryId = ulid();

    await prisma.tenant.create({
      data: { id: tenantId, name: `Pay Seller ${tenantId.slice(-6)}` },
    });
    await prisma.product.create({
      data: {
        id: productId,
        tenantId,
        status: 'published',
        slug: `pay-product-${productId.slice(-8).toLowerCase()}`,
        name: 'Payment Brake Pads',
        description: 'Payment integration fixture',
        publishedAt: new Date(),
      },
    });
    await prisma.variant.create({
      data: {
        id: variantId,
        productId,
        tenantId,
        sku: `PAY-${variantId.slice(-8)}`,
        name: 'Standard',
        attributes: { price, stock },
      },
    });
    await prisma.inventoryItem.create({
      data: {
        id: inventoryId,
        tenantId,
        catalogVariantId: variantId,
        onHandQuantity: stock,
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
      .send({ lines: [{ variantId, quantity: 2 }] })
      .expect(200);
    const quote = await request(server)
      .get('/checkout/quote')
      .set('x-cart-session', token)
      .expect(200);
    const checkout = await request(server)
      .post('/checkout')
      .set('x-cart-session', token)
      .set('idempotency-key', `pay-checkout-${ulid()}`)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'mobile_money',
        quoteFingerprint: quote.body.quoteFingerprint,
      })
      .expect(201);

    const orderId = checkout.body.orders[0].id as string;
    const persistedOrder = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    return {
      token,
      tenantId,
      order: {
        id: persistedOrder.id,
        totalAmount: persistedOrder.totalAmount,
        status: persistedOrder.status,
      },
    };
  }

  async function initiate(
    fixture: Awaited<ReturnType<typeof createPaidOrderFixture>>,
    key: string,
  ) {
    return request(server)
      .post('/payments/intents')
      .set('x-cart-session', fixture.token)
      .set('idempotency-key', key)
      .send({
        orderId: fixture.order.id,
        tenantId: fixture.tenantId,
        method: 'mobile_money',
        idempotencyKey: key,
        returnUrl: 'https://storefront.example/payment/return',
      });
  }

  it('initiates once, replays idempotently, rejects conflicting reuse, and applies success webhook', async () => {
    const fixture = await createPaidOrderFixture();
    const key = `pay-${ulid()}`;

    const initiated = await initiate(fixture, key);
    expect(initiated.status).toBe(201);
    expect(initiated.body).toEqual(
      expect.objectContaining({
        status: 'processing',
        attemptStatus: 'processing',
        provider: 'sandbox',
        idempotentReplay: false,
        amount: expect.objectContaining({ currency: 'ETB' }),
      }),
    );
    expect(initiated.body.clientAction.type).toBe('instructions');
    expect(initiated.body.clientAction.token).toBe(initiated.body.providerReference);

    const replay = await initiate(fixture, key);
    expect(replay.status).toBe(201);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body.paymentId).toBe(initiated.body.paymentId);
    expect(replay.body.paymentAttemptId).toBe(initiated.body.paymentAttemptId);

    const paymentRows = await prisma.payment.findMany({
      where: { orderId: fixture.order.id },
      include: { attempts: true },
    });
    expect(paymentRows).toHaveLength(1);
    expect(paymentRows[0].attempts).toHaveLength(1);
    expect(Number(paymentRows[0].amountMinor)).toBe(initiated.body.amount.amountMinor);

    await request(server)
      .post('/payments/intents')
      .set('x-cart-session', fixture.token)
      .set('idempotency-key', key)
      .send({
        orderId: fixture.order.id,
        tenantId: fixture.tenantId,
        method: 'card',
        idempotencyKey: key,
      })
      .expect(409);

    const unsignedPayload = {
      provider: 'sandbox',
      providerEventId: `evt-${ulid()}`,
      eventType: 'payment.succeeded',
      occurredAt: new Date().toISOString(),
      paymentId: initiated.body.paymentId,
      paymentAttemptId: initiated.body.paymentAttemptId,
      providerReference: initiated.body.providerReference,
      payload: {},
    };
    await request(server).post('/payments/webhook').send(unsignedPayload).expect(400);
    expect(
      await prisma.paymentProviderEvent.count({
        where: { providerEventId: unsignedPayload.providerEventId },
      }),
    ).toBe(0);

    const unknownReferencePayload = {
      provider: 'sandbox',
      providerEventId: `evt-${ulid()}`,
      eventType: 'payment.succeeded',
      occurredAt: new Date().toISOString(),
      paymentId: ulid(),
      paymentAttemptId: ulid(),
      payload: {},
    };
    await request(server)
      .post('/payments/webhook')
      .set('x-payment-signature', webhookSignature(unknownReferencePayload))
      .send(unknownReferencePayload)
      .expect(400);
    const orphanEvent = await prisma.paymentProviderEvent.findUniqueOrThrow({
      where: {
        provider_providerEventId: {
          provider: 'sandbox',
          providerEventId: unknownReferencePayload.providerEventId,
        },
      },
    });
    expect(orphanEvent.paymentId).toBeNull();
    expect(orphanEvent.processingStatus).toBe('failed');

    await request(server)
      .post('/payments/webhook')
      .set('x-payment-signature', webhookSignature(unsignedPayload))
      .send(unsignedPayload)
      .expect(201);
    await request(server)
      .post('/payments/webhook')
      .set('x-payment-signature', webhookSignature(unsignedPayload))
      .send(unsignedPayload)
      .expect(201);

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: initiated.body.paymentId },
      include: { attempts: true },
    });
    expect(payment.status).toBe('succeeded');
    expect(payment.attempts[0].status).toBe('completed');
    expect(payment.attempts[0].completedAt).toBeTruthy();
    expect(
      await prisma.paymentProviderEvent.count({
        where: { providerEventId: unsignedPayload.providerEventId },
      }),
    ).toBe(1);

    const paymentView = await request(server)
      .get(`/payments/${initiated.body.paymentId}`)
      .set('x-cart-session', fixture.token)
      .expect(200);
    expect(paymentView.body.status).toBe('succeeded');
    expect(paymentView.body.method).toBe('mobile_money');
    expect(paymentView.body.attempts[0].status).toBe('completed');
    expect(paymentView.body.attempts[0].clientAction.type).toBe('instructions');
    expect(paymentView.body.attempts[0].providerReference).toBe(initiated.body.providerReference);

    const orderPayments = await request(server)
      .get(`/payments/order/${fixture.order.id}`)
      .set('x-cart-session', fixture.token)
      .expect(200);
    expect(orderPayments.body.payments).toHaveLength(1);

    const unrelatedSession = await request(server).post('/carts/session').expect(200);
    await request(server)
      .get(`/payments/${initiated.body.paymentId}`)
      .set('x-cart-session', unrelatedSession.body.sessionToken)
      .expect(404);

    const orderAfter = await prisma.order.findUniqueOrThrow({ where: { id: fixture.order.id } });
    expect(orderAfter.status).toBe(fixture.order.status);
  });

  it('treats failure as terminal payment truth, never cancels the order, and allows a fresh retry', async () => {
    const fixture = await createPaidOrderFixture();
    const firstKey = `pay-${ulid()}`;
    const first = await initiate(fixture, firstKey);
    expect(first.status).toBe(201);

    const failurePayload = {
      provider: 'sandbox',
      providerEventId: `evt-${ulid()}`,
      eventType: 'payment.failed',
      occurredAt: new Date().toISOString(),
      paymentId: first.body.paymentId,
      paymentAttemptId: first.body.paymentAttemptId,
      providerReference: first.body.providerReference,
      payload: { reason: 'insufficient_funds' },
    };
    const failureResponse = await request(server)
      .post('/payments/webhook')
      .set('x-payment-signature', webhookSignature(failurePayload))
      .send(failurePayload);
    expect(failureResponse.status).toBe(201);

    const failedPayment = await prisma.payment.findUniqueOrThrow({
      where: { id: first.body.paymentId },
      include: { attempts: true },
    });
    expect(failedPayment.status).toBe('failed');
    expect(failedPayment.attempts[0].status).toBe('failed');
    expect(failedPayment.attempts[0].failureReason).toContain('insufficient_funds');

    const orderAfterFailure = await prisma.order.findUniqueOrThrow({
      where: { id: fixture.order.id },
    });
    expect(orderAfterFailure.status).toBe(fixture.order.status);

    // A late success cannot rewrite terminal failure into success.
    const lateSuccess = {
      ...failurePayload,
      providerEventId: `evt-${ulid()}`,
      eventType: 'payment.succeeded',
    };
    await request(server)
      .post('/payments/webhook')
      .set('x-payment-signature', webhookSignature(lateSuccess))
      .send(lateSuccess)
      .expect(201);
    const stillFailed = await prisma.payment.findUniqueOrThrow({
      where: { id: first.body.paymentId },
    });
    expect(stillFailed.status).toBe('failed');

    const retryKey = `pay-${ulid()}`;
    const retry = await initiate(fixture, retryKey);
    expect(retry.status).toBe(201);
    expect(retry.body.paymentId).not.toBe(first.body.paymentId);
    expect(retry.body.idempotentReplay).toBe(false);

    const allPayments = await prisma.payment.findMany({
      where: { orderId: fixture.order.id },
      include: { attempts: true },
    });
    expect(allPayments).toHaveLength(2);
    expect(allPayments.flatMap((payment) => payment.attempts)).toHaveLength(2);

    const timeoutPayload = {
      provider: 'sandbox',
      providerEventId: `evt-${ulid()}`,
      eventType: 'payment.timeout',
      occurredAt: new Date().toISOString(),
      paymentId: retry.body.paymentId,
      paymentAttemptId: retry.body.paymentAttemptId,
      providerReference: retry.body.providerReference,
      payload: {},
    };
    await request(server)
      .post('/payments/webhook')
      .set('x-payment-signature', webhookSignature(timeoutPayload))
      .send(timeoutPayload)
      .expect(201);

    const timedOutPayment = await prisma.payment.findUniqueOrThrow({
      where: { id: retry.body.paymentId },
      include: { attempts: true },
    });
    expect(timedOutPayment.status).toBe('processing');
    expect(timedOutPayment.attempts[0].status).toBe('timeout');

    const reconciledSuccess = {
      ...timeoutPayload,
      providerEventId: `evt-${ulid()}`,
      eventType: 'payment.succeeded',
    };
    await request(server)
      .post('/payments/webhook')
      .set('x-payment-signature', webhookSignature(reconciledSuccess))
      .send(reconciledSuccess)
      .expect(201);

    const convergedPayment = await prisma.payment.findUniqueOrThrow({
      where: { id: retry.body.paymentId },
      include: { attempts: true },
    });
    expect(convergedPayment.status).toBe('succeeded');
    expect(convergedPayment.attempts[0].status).toBe('timeout');

    const orderAfterRetry = await prisma.order.findUniqueOrThrow({
      where: { id: fixture.order.id },
    });
    expect(orderAfterRetry.status).toBe(fixture.order.status);
  });
});
