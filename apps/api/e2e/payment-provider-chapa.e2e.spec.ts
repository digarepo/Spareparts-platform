import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { createHmac } from 'node:crypto';
import { ulid } from 'ulid';
import { AppModule } from '../src/app.module';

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

const CHAPA_PRIVATE_KEY = 'CHAPA_TEST_PRIV_e2e_configured_key';
const CHAPA_WEBHOOK_SECRET = 'e2e-chapa-webhook-secret';
const CHAPA_REFERENCE = 'CHE2EREFERENCE';

function signRawChapaWebhook(rawBody: string): string {
  return createHmac('sha256', CHAPA_WEBHOOK_SECRET).update(rawBody).digest('hex');
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * Chapa provider integration coverage over the real HTTP/payment boundary.
 * Network IO is mocked, while webhook verification uses exact raw request bytes.
 */
describe('Chapa payment provider E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let prisma: PrismaClient;
  const originalEnvironment = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('DATABASE_URL/SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    prisma = createPrismaClient(adminDatabaseUrl);
    await prisma.$connect();

    process.env.CHAPA_PRIVATE_KEY = CHAPA_PRIVATE_KEY;
    process.env.CHAPA_WEBHOOK_SECRET = CHAPA_WEBHOOK_SECRET;
    process.env.CHAPA_ENVIRONMENT = 'test';
    process.env.CHAPA_CALLBACK_URL = 'https://api.example.test/payments/webhook/chapa';
    process.env.PAYMENT_RETURN_ALLOWED_ORIGINS = 'https://storefront.example';

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    server = app.getHttpServer();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    globalThis.fetch = originalFetch;
    process.env = { ...originalEnvironment };
    await app.close();
    await prisma.$disconnect();
  });

  async function createOrderFixture() {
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
    const tenantId = ulid();
    const productId = ulid();
    const variantId = ulid();
    await prisma.tenant.create({
      data: { id: tenantId, name: `Chapa Seller ${tenantId.slice(-5)}` },
    });
    await prisma.product.create({
      data: {
        id: productId,
        tenantId,
        status: 'published',
        slug: `chapa-product-${productId.slice(-8).toLowerCase()}`,
        name: 'Chapa Integration Part',
        publishedAt: new Date(),
      },
    });
    await prisma.variant.create({
      data: {
        id: variantId,
        productId,
        tenantId,
        sku: `CHAPA-${variantId.slice(-8)}`,
        name: 'Standard',
        attributes: { price: 125, stock: 4 },
      },
    });
    await prisma.inventoryItem.create({
      data: {
        id: ulid(),
        tenantId,
        catalogVariantId: variantId,
        onHandQuantity: 4,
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
    const quote = await request(server)
      .get('/checkout/quote')
      .set('x-cart-session', token)
      .expect(200);
    const checkout = await request(server)
      .post('/checkout')
      .set('x-cart-session', token)
      .set('idempotency-key', `chapa-checkout-${ulid()}`)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'mobile_money',
        quoteFingerprint: quote.body.quoteFingerprint,
      })
      .expect(201);
    const orderId = checkout.body.orders[0].id as string;
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    return { token, orderId, totalAmountMinor: Math.round(Number(order.totalAmount) * 100) };
  }

  it('initiates hosted checkout, authenticates raw-body webhooks, verifies server-side, and escrows success', async () => {
    const fixture = await createOrderFixture();
    let hostedRequestBody: Record<string, unknown> | undefined;
    let verifyAmountMinor: number | undefined;

    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://api.chapa.global/v2/payments/hosted') {
        hostedRequestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          status: 'success',
          message: 'Payment initiated successfully',
          data: {
            checkout_url: `https://checkout.chapa.global/${CHAPA_REFERENCE}`,
            created_at: '2026-10-05T09:30:00Z',
            expires_at: '2026-10-06T09:30:00Z',
          },
        });
      }
      if (url === `https://api.chapa.global/v2/payments/${CHAPA_REFERENCE}/verify`) {
        return jsonResponse({
          status: 'success',
          message: 'Payment verification result',
          data: {
            chapa_reference: CHAPA_REFERENCE,
            merchant_reference: hostedRequestBody?.merchant_reference,
            amount: verifyAmountMinor ?? hostedRequestBody?.amount,
            currency: 'ETB',
            status: 'SUCCESS',
            payment_method: 'telebirr',
          },
        });
      }
      throw new Error(`Unexpected fetch target: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const key = `chapa-session-${ulid()}`;
    await request(server)
      .post('/payments/sessions')
      .set('x-cart-session', fixture.token)
      .set('idempotency-key', `${key}-rejected`)
      .send({
        orderIds: [fixture.orderId],
        method: 'mobile_money',
        provider: 'chapa',
        idempotencyKey: `${key}-rejected`,
        returnUrl: 'https://evil.example/phishing-return',
      })
      .expect(400);

    const initiated = await request(server)
      .post('/payments/sessions')
      .set('x-cart-session', fixture.token)
      .set('idempotency-key', key)
      .send({
        orderIds: [fixture.orderId],
        method: 'mobile_money',
        provider: 'chapa',
        idempotencyKey: key,
        returnUrl: 'https://storefront.example/payment/return',
      })
      .expect(201);

    expect(initiated.body.provider).toBe('chapa');
    expect(initiated.body.providerReference).toBe(CHAPA_REFERENCE);
    expect(initiated.body.clientAction).toEqual({
      type: 'redirect',
      url: `https://checkout.chapa.global/${CHAPA_REFERENCE}`,
    });
    expect(hostedRequestBody).toEqual(
      expect.objectContaining({
        amount: fixture.totalAmountMinor,
        currency: 'ETB',
        callback_url: 'https://api.example.test/payments/webhook/chapa',
        return_url: 'https://storefront.example/payment/return',
        preferred_payment_methods: ['telebirr'],
      }),
    );
    expect(hostedRequestBody?.merchant_reference).toMatch(/^[a-z0-9]{20}$/);
    expect((hostedRequestBody?.meta as Record<string, unknown>).payment_session_id).toBe(
      initiated.body.paymentSessionId,
    );

    const nativeWebhook = {
      webhook_type: 'payment',
      event: 'payment.success',
      status: 'success',
      mode: 'test',
      payment_type: 'API',
      currency: 'ETB',
      amount: String(fixture.totalAmountMinor),
      service_fee: '0',
      merchant_reference: hostedRequestBody?.merchant_reference,
      chapa_reference: CHAPA_REFERENCE,
      payment_method: 'telebirr',
      meta: {
        payment_session_id: initiated.body.paymentSessionId,
        order_ids: [fixture.orderId],
      },
      created_at: '2026-10-05T09:30:00Z',
      updated_at: '2026-10-05T09:31:00Z',
    };

    // A server-verification mismatch is rejected as financial evidence and is
    // stored as a failed inbox row; it never mutates payment/session truth.
    verifyAmountMinor = fixture.totalAmountMinor + 100;
    const mismatchedRaw = JSON.stringify({ ...nativeWebhook, updated_at: '2026-10-05T09:31:01Z' });
    await request(server)
      .post('/payments/webhook/chapa')
      .set('content-type', 'application/json')
      .set('x-chapa-signature', signRawChapaWebhook(mismatchedRaw))
      .send(mismatchedRaw)
      .expect(400);
    let sessionRow = await prisma.paymentSession.findUniqueOrThrow({
      where: { id: initiated.body.paymentSessionId },
    });
    expect(sessionRow.status).toBe('processing');
    expect(
      await prisma.paymentProviderEvent.count({
        where: { provider: 'chapa', processingStatus: 'failed' },
      }),
    ).toBe(1);

    // A valid success webhook must verify exact raw bytes, then invoke the
    // server-side verification API before payment success and escrow creation.
    verifyAmountMinor = undefined;
    const raw = JSON.stringify(nativeWebhook);
    const accepted = await request(server)
      .post('/payments/webhook/chapa')
      .set('content-type', 'application/json')
      .set('x-chapa-signature', signRawChapaWebhook(raw))
      .send(raw)
      .expect(201);
    expect(accepted.body).toEqual(expect.objectContaining({ accepted: true, duplicate: false }));

    sessionRow = await prisma.paymentSession.findUniqueOrThrow({
      where: { id: initiated.body.paymentSessionId },
    });
    expect(sessionRow.status).toBe('succeeded');
    const payments = await prisma.payment.findMany({
      where: { paymentSessionId: initiated.body.paymentSessionId },
    });
    expect(payments).toHaveLength(1);
    expect(payments[0].status).toBe('succeeded');
    expect(
      await prisma.paymentEscrowControl.count({
        where: { paymentSessionId: initiated.body.paymentSessionId, status: 'in_escrow' },
      }),
    ).toBe(1);

    // Exact provider retries are replay-safe; reserialized/tampered bytes fail.
    const duplicate = await request(server)
      .post('/payments/webhook/chapa')
      .set('content-type', 'application/json')
      .set('x-chapa-signature', signRawChapaWebhook(raw))
      .send(raw)
      .expect(201);
    expect(duplicate.body.duplicate).toBe(true);

    const tampered = JSON.stringify({
      ...nativeWebhook,
      amount: String(fixture.totalAmountMinor + 1),
    });
    await request(server)
      .post('/payments/webhook/chapa')
      .set('content-type', 'application/json')
      .set('x-chapa-signature', signRawChapaWebhook(raw))
      .send(tampered)
      .expect(400);

    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes('/verify'))).toBe(true);
  });
});
