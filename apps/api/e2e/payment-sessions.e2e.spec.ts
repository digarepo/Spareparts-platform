import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { AppModule } from '../src/app.module';
import { TokenService } from '../src/infrastructure/token.service';
import { SandboxPaymentProvider } from '../src/modules/payments/providers/sandbox-payment.provider';
import { OrderReconciliationPort } from '@spareparts/domains/payments';
import {
  decimalStringToMinorUnits,
  type PaymentCoverageEvaluation,
} from '@spareparts/contracts/payments';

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

/** End-to-end coverage for pay-once sessions, splits, coverage, and escrow. */
describe('Payment sessions E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let prisma: PrismaClient;
  let platformToken: string;
  const coverageEvents: PaymentCoverageEvaluation[] = [];

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('DATABASE_URL/SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    prisma = createPrismaClient(adminDatabaseUrl);
    await prisma.$connect();
    platformToken = await new TokenService().generateAccessToken({
      identityId: ulid(),
      accountId: ulid(),
      scope: 'platform',
    });

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OrderReconciliationPort)
      .useValue({
        publishPaymentCoverage: async (evaluation: PaymentCoverageEvaluation) => {
          coverageEvents.push(evaluation);
        },
      })
      .compile();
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

  async function createSellerVariant(index: number, price: number) {
    const tenantId = ulid();
    const productId = ulid();
    const variantId = ulid();
    await prisma.tenant.create({
      data: { id: tenantId, name: `Session Seller ${index} ${tenantId.slice(-4)}` },
    });
    await prisma.product.create({
      data: {
        id: productId,
        tenantId,
        status: 'published',
        slug: `session-product-${productId.slice(-8).toLowerCase()}`,
        name: `Session Product ${index}`,
        publishedAt: new Date(),
      },
    });
    await prisma.variant.create({
      data: {
        id: variantId,
        productId,
        tenantId,
        sku: `SES-${variantId.slice(-8)}`,
        name: 'Standard',
        attributes: { price, stock: 5 },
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
    return { tenantId, variantId };
  }

  async function createTwoTenantOrdersFixture() {
    await ensureProductStatuses();
    const first = await createSellerVariant(1, 100);
    const second = await createSellerVariant(2, 250);
    const session = await request(server).post('/carts/session').expect(200);
    const token = session.body.sessionToken as string;
    await request(server)
      .put('/carts/lines')
      .set('x-cart-session', token)
      .send({
        lines: [
          { variantId: first.variantId, quantity: 1 },
          { variantId: second.variantId, quantity: 1 },
        ],
      })
      .expect(200);
    const quote = await request(server)
      .get('/checkout/quote')
      .set('x-cart-session', token)
      .expect(200);
    const checkout = await request(server)
      .post('/checkout')
      .set('x-cart-session', token)
      .set('idempotency-key', `session-checkout-${ulid()}`)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'mobile_money',
        quoteFingerprint: quote.body.quoteFingerprint,
      })
      .expect(201);
    expect(checkout.body.orders).toHaveLength(2);
    const orderIds = checkout.body.orders.map((order: { id: string }) => order.id).sort();
    const orders = await prisma.order.findMany({ where: { id: { in: orderIds } } });
    return { token, orderIds, orders };
  }

  function sessionWebhook(input: {
    eventType: string;
    paymentSessionId: string;
    providerReference?: string;
    reason?: string;
  }) {
    return {
      provider: 'sandbox',
      providerEventId: `evt-${ulid()}`,
      eventType: input.eventType,
      occurredAt: new Date().toISOString(),
      paymentSessionId: input.paymentSessionId,
      providerReference: input.providerReference,
      payload: input.reason ? { reason: input.reason } : {},
    };
  }

  it('creates one idempotent payment session, splits per tenant, evaluates coverage, and escrows success', async () => {
    const fixture = await createTwoTenantOrdersFixture();
    const key = `pay-session-${ulid()}`;
    const initiated = await request(server)
      .post('/payments/sessions')
      .set('x-cart-session', fixture.token)
      .set('idempotency-key', key)
      .send({ orderIds: fixture.orderIds, method: 'mobile_money', idempotencyKey: key })
      .expect(201);

    expect(initiated.body.status).toBe('processing');
    expect(initiated.body.splits).toHaveLength(2);
    expect(initiated.body.clientAction.type).toBe('instructions');
    const expectedTotal = fixture.orders.reduce(
      (total, order) => total + Number(order.totalAmount) * 100,
      0,
    );
    expect(initiated.body.totalAmount.amountMinor).toBe(expectedTotal);
    expect(
      initiated.body.splits.reduce(
        (total: number, split: { amount: { amountMinor: number } }) =>
          total + split.amount.amountMinor,
        0,
      ),
    ).toBe(expectedTotal);

    const replay = await request(server)
      .post('/payments/sessions')
      .set('x-cart-session', fixture.token)
      .set('idempotency-key', key)
      .send({ orderIds: fixture.orderIds, method: 'mobile_money', idempotencyKey: key })
      .expect(201);
    expect(replay.body.paymentSessionId).toBe(initiated.body.paymentSessionId);
    expect(replay.body.idempotentReplay).toBe(true);

    await request(server)
      .post('/payments/sessions')
      .set('x-cart-session', fixture.token)
      .set('idempotency-key', key)
      .send({ orderIds: [...fixture.orderIds].reverse(), method: 'card', idempotencyKey: key })
      .expect(409);

    for (const order of fixture.orders) {
      const coverage = await request(server)
        .get(`/payments/coverage/order/${order.id}`)
        .set('x-cart-session', fixture.token)
        .expect(200);
      expect(coverage.body.coverageStatus).toBe('insufficient');
    }

    const timeoutPayload = sessionWebhook({
      eventType: 'payment.timeout',
      paymentSessionId: initiated.body.paymentSessionId,
      providerReference: initiated.body.providerReference,
    });
    await request(server)
      .post('/payments/webhook')
      .set('x-payment-signature', webhookSignature(timeoutPayload))
      .send(timeoutPayload)
      .expect(201);

    const successPayload = sessionWebhook({
      eventType: 'payment.succeeded',
      paymentSessionId: initiated.body.paymentSessionId,
      providerReference: initiated.body.providerReference,
    });
    await request(server)
      .post('/payments/webhook')
      .set('x-payment-signature', webhookSignature(successPayload))
      .send(successPayload)
      .expect(201);

    const duplicate = await request(server)
      .post('/payments/webhook')
      .set('x-payment-signature', webhookSignature(successPayload))
      .send(successPayload)
      .expect(201);
    expect(duplicate.body.duplicate).toBe(true);

    const session = await request(server)
      .get(`/payments/sessions/${initiated.body.paymentSessionId}`)
      .set('x-cart-session', fixture.token)
      .expect(200);
    expect(session.body.status).toBe('succeeded');
    expect(session.body.failureReason).toBeUndefined();

    const successInboxEvent = await prisma.paymentProviderEvent.findUniqueOrThrow({
      where: {
        provider_providerEventId: {
          provider: 'sandbox',
          providerEventId: successPayload.providerEventId,
        },
      },
    });
    expect(successInboxEvent.paymentSessionId).toBe(initiated.body.paymentSessionId);
    expect(successInboxEvent.processingStatus).toBe('processed');

    const persistedPayments = await prisma.payment.findMany({
      where: { paymentSessionId: initiated.body.paymentSessionId },
    });
    expect(persistedPayments).toHaveLength(2);
    expect(persistedPayments.every((payment) => payment.status === 'succeeded')).toBe(true);

    for (const order of fixture.orders) {
      const coverage = await request(server)
        .get(`/payments/coverage/order/${order.id}`)
        .set('x-cart-session', fixture.token)
        .expect(200);
      expect(coverage.body.coverageStatus).toBe('complete');
      expect(coverage.body.amountCovered.amountMinor).toBe(Number(order.totalAmount) * 100);
    }

    const escrow = await request(server)
      .get(`/payments/escrow/session/${initiated.body.paymentSessionId}`)
      .set('x-cart-session', fixture.token)
      .expect(200);
    expect(escrow.body.escrowControls).toHaveLength(2);
    expect(
      escrow.body.escrowControls.every(
        (control: { status: string }) => control.status === 'in_escrow',
      ),
    ).toBe(true);

    const emittedForOrders = coverageEvents.filter(
      (event) => fixture.orderIds.includes(event.orderId) && event.coverageStatus === 'complete',
    );
    expect(emittedForOrders).toHaveLength(2);
    expect(new Set(emittedForOrders.map((event) => event.tenantId)).size).toBe(2);

    const firstControl = escrow.body.escrowControls[0];
    const releaseKey = `release-${ulid()}`;
    const released = await request(server)
      .post(`/payments/escrow/${firstControl.id}/release`)
      .set('authorization', `Bearer ${platformToken}`)
      .send({ reason: 'fulfillment_completed', idempotencyKey: releaseKey })
      .expect(201);
    expect(released.body.escrow.status).toBe('released');
    expect(released.body.idempotentReplay).toBe(false);

    const releaseReplay = await request(server)
      .post(`/payments/escrow/${firstControl.id}/release`)
      .set('authorization', `Bearer ${platformToken}`)
      .send({ reason: 'fulfillment_completed', idempotencyKey: releaseKey })
      .expect(201);
    expect(releaseReplay.body.idempotentReplay).toBe(true);

    await request(server)
      .post(`/payments/escrow/${firstControl.id}/return`)
      .set('authorization', `Bearer ${platformToken}`)
      .send({ reason: 'customer_dispute', idempotencyKey: `return-${ulid()}` })
      .expect(409);

    const unrelatedSession = await request(server).post('/carts/session').expect(200);
    await request(server)
      .get(`/payments/sessions/${initiated.body.paymentSessionId}`)
      .set('x-cart-session', unrelatedSession.body.sessionToken)
      .expect(404);
  });

  it('treats session failure as payment truth only and allows a fresh session retry', async () => {
    const fixture = await createTwoTenantOrdersFixture();
    const firstKey = `pay-session-${ulid()}`;
    const first = await request(server)
      .post('/payments/sessions')
      .set('x-cart-session', fixture.token)
      .set('idempotency-key', firstKey)
      .send({ orderIds: fixture.orderIds, method: 'mobile_money', idempotencyKey: firstKey })
      .expect(201);

    const failurePayload = sessionWebhook({
      eventType: 'payment.failed',
      paymentSessionId: first.body.paymentSessionId,
      providerReference: first.body.providerReference,
      reason: 'insufficient_funds',
    });
    await request(server)
      .post('/payments/webhook')
      .set('x-payment-signature', webhookSignature(failurePayload))
      .send(failurePayload)
      .expect(201);

    const failedSession = await prisma.paymentSession.findUniqueOrThrow({
      where: { id: first.body.paymentSessionId },
    });
    expect(failedSession.status).toBe('failed');
    const failedPayments = await prisma.payment.findMany({
      where: { paymentSessionId: first.body.paymentSessionId },
    });
    expect(failedPayments.every((payment) => payment.status === 'failed')).toBe(true);
    expect(
      await prisma.paymentEscrowControl.count({
        where: { paymentSessionId: first.body.paymentSessionId },
      }),
    ).toBe(0);
    const failureEvents = coverageEvents.filter(
      (event) =>
        fixture.orderIds.includes(event.orderId) && event.coverageStatus === 'insufficient',
    );
    expect(failureEvents.length).toBeGreaterThanOrEqual(2);
    for (const order of fixture.orders) {
      const persisted = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
      expect(persisted.status).toBe(order.status);
    }

    const retryKey = `pay-session-${ulid()}`;
    const retry = await request(server)
      .post('/payments/sessions')
      .set('x-cart-session', fixture.token)
      .set('idempotency-key', retryKey)
      .send({ orderIds: fixture.orderIds, method: 'mobile_money', idempotencyKey: retryKey })
      .expect(201);
    expect(retry.body.paymentSessionId).not.toBe(first.body.paymentSessionId);
    expect(retry.body.status).toBe('processing');
  });

  it('rejects split amounts and session totals that violate database financial invariants', async () => {
    const fixture = await createTwoTenantOrdersFixture();
    const order = fixture.orders[0];
    const correctAmountMinor = decimalStringToMinorUnits(order.totalAmount, order.currency);

    const mismatchedSplitSessionId = ulid();
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.paymentSession.create({
          data: {
            id: mismatchedSplitSessionId,
            customerId: order.customerId,
            currency: order.currency,
            totalAmountMinor: BigInt(correctAmountMinor - 1),
            status: 'pending',
            provider: 'sandbox',
            idempotencyKey: `bad-split-${ulid()}`,
            requestFingerprint: 'bad-split',
          },
        });
        await tx.paymentSessionOrder.create({
          data: { paymentSessionId: mismatchedSplitSessionId, orderId: order.id },
        });
        await tx.paymentSessionSplit.create({
          data: {
            id: ulid(),
            paymentSessionId: mismatchedSplitSessionId,
            orderId: order.id,
            tenantId: order.tenantId,
            amountMinor: BigInt(correctAmountMinor - 1),
            currency: order.currency,
          },
        });
      }),
    ).rejects.toThrow(/split amount does not equal its order obligation/);

    const mismatchedTotalSessionId = ulid();
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.paymentSession.create({
          data: {
            id: mismatchedTotalSessionId,
            customerId: order.customerId,
            currency: order.currency,
            totalAmountMinor: BigInt(correctAmountMinor + 1),
            status: 'pending',
            provider: 'sandbox',
            idempotencyKey: `bad-total-${ulid()}`,
            requestFingerprint: 'bad-total',
          },
        });
        await tx.paymentSessionOrder.create({
          data: { paymentSessionId: mismatchedTotalSessionId, orderId: order.id },
        });
        await tx.paymentSessionSplit.create({
          data: {
            id: ulid(),
            paymentSessionId: mismatchedTotalSessionId,
            orderId: order.id,
            tenantId: order.tenantId,
            amountMinor: BigInt(correctAmountMinor),
            currency: order.currency,
          },
        });
      }),
    ).rejects.toThrow(/split sum .* does not equal session total/);

    expect(await prisma.paymentSession.count({ where: { id: mismatchedSplitSessionId } })).toBe(0);
    expect(await prisma.paymentSession.count({ where: { id: mismatchedTotalSessionId } })).toBe(0);
  });
});
