import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { constants as cryptoConstants, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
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

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const API_BASE = 'https://developerportal.ethiotelebirr.et:38443/apiaccess/payment/gateway';
const PREPAY_ID = 'TELEBIRR_E2E_PREPAY';

function canonical(fields: Record<string, unknown>): string {
  const flattened = new Map<string, string>();
  for (const [key, value] of Object.entries(fields)) {
    if (
      ['sign', 'sign_type'].includes(key) ||
      value === undefined ||
      value === null ||
      value === ''
    )
      continue;
    if (key === 'biz_content' && value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [nestedKey, nestedValue] of Object.entries(value as Record<string, unknown>)) {
        if (nestedValue !== undefined && nestedValue !== null && nestedValue !== '') {
          flattened.set(nestedKey, String(nestedValue));
        }
      }
    } else if (typeof value !== 'object') {
      flattened.set(key, String(value));
    }
  }
  return [...flattened.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
}

function rsaSign(message: string): string {
  return cryptoSign('sha256', Buffer.from(message), {
    key: PRIVATE_KEY,
    padding: cryptoConstants.RSA_PKCS1_PSS_PADDING,
    saltLength: cryptoConstants.RSA_PSS_SALTLEN_DIGEST,
  }).toString('base64');
}

function signedNotification(fields: Record<string, unknown>): Record<string, unknown> {
  const notification = { ...fields, sign_type: 'SHA256WithRSA' };
  const aliased = { ...notification };
  if (aliased.transId && !aliased.trans_id) {
    aliased.trans_id = aliased.transId;
    delete (aliased as Record<string, unknown>).transId;
  }
  return { ...notification, sign: rsaSign(canonical(aliased)) };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Telebirr payment provider E2E', () => {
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

    process.env.TELEBIRR_ENVIRONMENT = 'test';
    process.env.TELEBIRR_FABRIC_APP_ID = 'e2e-fabric-app-id';
    process.env.TELEBIRR_APP_SECRET = 'e2e-app-secret';
    process.env.TELEBIRR_MERCHANT_APP_ID = 'e2e-merchant-app-id';
    process.env.TELEBIRR_MERCHANT_CODE = '123456';
    process.env.TELEBIRR_NOTIFY_URL = 'https://api.example.test/payments/webhook/telebirr';
    process.env.TELEBIRR_PRIVATE_KEY = PRIVATE_KEY;
    process.env.TELEBIRR_PUBLIC_KEY = PUBLIC_KEY;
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
      data: { id: tenantId, name: `Telebirr Seller ${tenantId.slice(-5)}` },
    });
    await prisma.product.create({
      data: {
        id: productId,
        tenantId,
        status: 'published',
        slug: `telebirr-product-${productId.slice(-8).toLowerCase()}`,
        name: 'Telebirr Integration Part',
        publishedAt: new Date(),
      },
    });
    await prisma.variant.create({
      data: {
        id: variantId,
        productId,
        tenantId,
        sku: `TEL-${variantId.slice(-8)}`,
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
      .set('idempotency-key', `telebirr-checkout-${ulid()}`)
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

  it('initiates signed hosted checkout, authenticates notifications, verifies server-side, and escrows success', async () => {
    const fixture = await createOrderFixture();
    let preorderBody: Record<string, unknown> | undefined;
    let queryAmount: string | undefined;
    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url === `${API_BASE}/payment/v1/token`) {
        return jsonResponse({
          token: 'e2e-fabric-token',
          expirationDate: String(Date.now() + 3_600_000),
        });
      }
      if (url === `${API_BASE}/payment/v1/merchant/preOrder`) {
        preorderBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({ code: '0', biz_content: { prepay_id: PREPAY_ID } });
      }
      if (url === `${API_BASE}/payment/v1/merchant/queryOrder`) {
        const merchantOrderId = `S${initiatedSessionId}`;
        return jsonResponse({
          code: '0',
          biz_content: {
            merch_order_id: merchantOrderId,
            trade_status: 'Completed',
            total_amount: queryAmount ?? (fixture.totalAmountMinor / 100).toFixed(2),
            trans_currency: 'ETB',
            payment_order_id: 'TELEBIRR_ORDER_1',
          },
        });
      }
      throw new Error(`Unexpected fetch target: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const key = `telebirr-session-${ulid()}`;
    const initiated = await request(server)
      .post('/payments/sessions')
      .set('x-cart-session', fixture.token)
      .set('idempotency-key', key)
      .send({
        orderIds: [fixture.orderId],
        method: 'mobile_money',
        provider: 'telebirr',
        idempotencyKey: key,
        returnUrl: 'https://storefront.example/payment/return',
      })
      .expect(201);

    const initiatedSessionId = initiated.body.paymentSessionId as string;
    expect(initiated.body.provider).toBe('telebirr');
    expect(initiated.body.providerReference).toBe(`S${initiatedSessionId}`);
    expect(initiated.body.clientAction.type).toBe('redirect');
    expect(initiated.body.clientAction.url).toContain('/payment/web/paygate?');
    expect(preorderBody?.sign_type).toBe('SHA256WithRSA');
    expect((preorderBody?.biz_content as Record<string, unknown>).notify_url).toBe(
      'https://api.example.test/payments/webhook/telebirr',
    );
    expect((preorderBody?.biz_content as Record<string, unknown>).redirect_url).toBe(
      'https://storefront.example/payment/return',
    );

    const checkoutUrl = new URL(initiated.body.clientAction.url as string);
    expect(checkoutUrl.searchParams.get('prepay_id')).toBe(PREPAY_ID);
    expect(checkoutUrl.searchParams.get('sign')).toBeTruthy();
    expect(checkoutUrl.searchParams.get('redirect_url')).toBeNull();

    const notification = signedNotification({
      merch_order_id: `S${initiatedSessionId}`,
      payment_order_id: 'TELEBIRR_ORDER_1',
      transId: 'SMS12345',
      trade_status: 'Completed',
      total_amount: (fixture.totalAmountMinor / 100).toFixed(2),
      trans_currency: 'ETB',
      trans_end_time: '1760000000000',
      notify_time: '1760000000000',
    });

    queryAmount = ((fixture.totalAmountMinor + 100) / 100).toFixed(2);
    const mismatched = signedNotification({ ...notification, notify_time: '1760000001000' });
    await request(server)
      .post('/payments/webhook/telebirr')
      .set('content-type', 'application/json')
      .send(mismatched)
      .expect(400);
    let sessionRow = await prisma.paymentSession.findUniqueOrThrow({
      where: { id: initiatedSessionId },
    });
    expect(sessionRow.status).toBe('processing');

    queryAmount = undefined;
    const accepted = await request(server)
      .post('/payments/webhook/telebirr')
      .set('content-type', 'application/json')
      .send(notification)
      .expect(200);
    expect(accepted.body).toEqual(expect.objectContaining({ success: true, duplicate: false }));

    sessionRow = await prisma.paymentSession.findUniqueOrThrow({
      where: { id: initiatedSessionId },
    });
    expect(sessionRow.status).toBe('succeeded');
    const payments = await prisma.payment.findMany({
      where: { paymentSessionId: initiatedSessionId },
    });
    expect(payments).toHaveLength(1);
    expect(payments[0].status).toBe('succeeded');
    expect(
      await prisma.paymentEscrowControl.count({
        where: { paymentSessionId: initiatedSessionId, status: 'in_escrow' },
      }),
    ).toBe(1);

    const duplicate = await request(server)
      .post('/payments/webhook/telebirr')
      .set('content-type', 'application/json')
      .send(notification)
      .expect(200);
    expect(duplicate.body.duplicate).toBe(true);

    await request(server)
      .post('/payments/webhook/telebirr')
      .set('content-type', 'application/json')
      .send({ ...notification, total_amount: ((fixture.totalAmountMinor + 1) / 100).toFixed(2) })
      .expect(400);
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes('queryOrder'))).toBe(true);
  });
});
