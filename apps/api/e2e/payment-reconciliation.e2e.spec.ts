import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { AppModule } from '../src/app.module';
import { PaymentReconciliationScheduler } from '../src/modules/payments/payment-reconciliation.scheduler';
import { PaymentReconciliationService } from '../src/modules/payments/payment-reconciliation.service';
import { PrismaService } from '../src/prisma/prisma.service';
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

const CHAPA_PRIVATE_KEY = 'CHAPA_TEST_PRIV_reconciliation_e2e_key';
const CHAPA_WEBHOOK_SECRET = 'reconciliation-e2e-webhook-secret';

interface HostedCheckoutRecord {
  amountMinor: number;
  currency: string;
  merchantReference: string;
}

interface VerificationBehavior {
  providerStatus: 'SUCCESS' | 'FAILED' | 'PENDING' | 'CANCELLED';
  amountDelta?: number;
  merchantReference?: string;
  providerReference?: string;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * Reconciliation coverage over the real HTTP/payment persistence boundary.
 *
 * Chapa network IO is mocked at fetch, but initiation, provider references,
 * verification parsing, append-only evidence, lifecycle transitions, coverage,
 * and escrow behavior all execute through the production-shaped services.
 */
describe('Payment reconciliation E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let prisma: PrismaClient;
  let platformToken: string;
  const originalEnvironment = { ...process.env };
  const originalFetch = globalThis.fetch;
  const hostedByReference = new Map<string, HostedCheckoutRecord>();
  const verificationBehavior = new Map<string, VerificationBehavior>();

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

    process.env.CHAPA_PRIVATE_KEY = CHAPA_PRIVATE_KEY;
    process.env.CHAPA_WEBHOOK_SECRET = CHAPA_WEBHOOK_SECRET;
    process.env.CHAPA_ENVIRONMENT = 'test';
    process.env.CHAPA_CALLBACK_URL = 'https://api.example.test/payments/webhook/chapa';
    process.env.PAYMENT_RETURN_ALLOWED_ORIGINS = 'https://storefront.example';

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://api.chapa.global/v2/payments/hosted' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as {
          amount: number;
          currency: string;
          merchant_reference: string;
        };
        const reference = `CHAPA_RECON_${ulid()}`;
        hostedByReference.set(reference, {
          amountMinor: body.amount,
          currency: body.currency,
          merchantReference: body.merchant_reference,
        });
        return jsonResponse({
          status: 'success',
          data: {
            checkout_url: `https://checkout.chapa.co/pay/${reference}`,
            created_at: new Date().toISOString(),
          },
        });
      }

      const verifyMatch = url.match(
        /^https:\/\/api\.chapa\.global\/v2\/payments\/([^/]+)\/verify$/,
      );
      if (verifyMatch && init?.method === 'GET') {
        const reference = decodeURIComponent(verifyMatch[1]);
        const hosted = hostedByReference.get(reference);
        if (!hosted) {
          return jsonResponse({ status: 'error', message: 'unknown payment' }, 404);
        }
        const behavior = verificationBehavior.get(reference) ?? { providerStatus: 'PENDING' };
        return jsonResponse({
          status: 'success',
          data: {
            status: behavior.providerStatus,
            amount: hosted.amountMinor + (behavior.amountDelta ?? 0),
            currency: hosted.currency,
            chapa_reference: behavior.providerReference ?? reference,
            merchant_reference: behavior.merchantReference ?? hosted.merchantReference,
            payment_method: 'telebirr',
          },
        });
      }
      throw new Error(`Unexpected fetch in reconciliation e2e: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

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

  beforeEach(() => {
    hostedByReference.clear();
    verificationBehavior.clear();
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

  async function createOrderFixture(price = 125) {
    await ensureProductStatuses();
    const tenantId = ulid();
    const productId = ulid();
    const variantId = ulid();
    await prisma.tenant.create({
      data: { id: tenantId, name: `Reconciliation Seller ${tenantId.slice(-5)}` },
    });
    await prisma.product.create({
      data: {
        id: productId,
        tenantId,
        status: 'published',
        slug: `recon-product-${productId.slice(-8).toLowerCase()}`,
        name: 'Reconciliation Integration Part',
        publishedAt: new Date(),
      },
    });
    await prisma.variant.create({
      data: {
        id: variantId,
        productId,
        tenantId,
        sku: `RECON-${variantId.slice(-8)}`,
        name: 'Standard',
        attributes: { price, stock: 4 },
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
      .set('idempotency-key', `recon-checkout-${ulid()}`)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'mobile_money',
        quoteFingerprint: quote.body.quoteFingerprint,
      })
      .expect(201);
    const orderId = checkout.body.orders[0].id as string;
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    return { token, tenantId, orderId, orderStatus: order.status };
  }

  async function initiateDirectPayment(fixture: Awaited<ReturnType<typeof createOrderFixture>>) {
    const key = `recon-pay-${ulid()}`;
    const response = await request(server)
      .post('/payments/intents')
      .set('x-cart-session', fixture.token)
      .set('idempotency-key', key)
      .send({
        orderId: fixture.orderId,
        tenantId: fixture.tenantId,
        method: 'mobile_money',
        provider: 'chapa',
        idempotencyKey: key,
        returnUrl: 'https://storefront.example/payment/return',
      })
      .expect(201);
    return response.body as {
      paymentId: string;
      paymentAttemptId: string;
      providerReference: string;
      amount: { amountMinor: number; currency: string };
    };
  }

  async function runReconciliation() {
    return request(server)
      .post('/payments/reconciliation/run')
      .set('authorization', `Bearer ${platformToken}`)
      .send({ olderThanMinutes: 0, limit: 100, provider: 'chapa' })
      .expect(201);
  }

  it('reconciles a successful direct payment through provider verification evidence', async () => {
    const fixture = await createOrderFixture();
    const initiated = await initiateDirectPayment(fixture);
    verificationBehavior.set(initiated.providerReference, { providerStatus: 'SUCCESS' });

    await request(server).post('/payments/reconciliation/run').send({}).expect(401);
    await request(server)
      .post('/payments/reconciliation/run')
      .set('authorization', `Bearer ${platformToken}`)
      .send({ provider: 'not-a-provider' })
      .expect(400);

    const result = await runReconciliation();
    const item = result.body.items.find(
      (entry: { paymentId?: string }) => entry.paymentId === initiated.paymentId,
    );
    expect(item).toEqual(
      expect.objectContaining({
        targetType: 'payment',
        outcome: 'reconciled',
        paymentStatus: 'succeeded',
        provider: 'chapa',
        providerReference: initiated.providerReference,
      }),
    );

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: initiated.paymentId },
      include: { attempts: true },
    });
    expect(payment.status).toBe('succeeded');
    expect(payment.attempts[0].status).toBe('completed');
    expect(payment.attempts[0].completedAt).toBeTruthy();

    const evidence = await prisma.paymentProviderEvent.findFirstOrThrow({
      where: { paymentId: initiated.paymentId, eventType: 'payment.succeeded' },
    });
    expect(evidence.providerEventId.startsWith('verify_')).toBe(true);
    expect(evidence.processingStatus).toBe('processed');
    expect(JSON.stringify(evidence.rawPayload)).toContain('server_side_verification');

    const projection = await prisma.paymentCoverageProjection.findUniqueOrThrow({
      where: { orderId: fixture.orderId },
    });
    expect(projection.coverageStatus).toBe('complete');
    expect(Number(projection.amountCoveredMinor)).toBe(initiated.amount.amountMinor);
    expect(Number(projection.amountDueMinor)).toBe(initiated.amount.amountMinor);
    expect(projection.contributingPaymentIds).toEqual([initiated.paymentId]);

    await request(server).get('/payments/reconciliation/coverage').expect(401);
    await request(server)
      .get('/payments/reconciliation/coverage?coverageStatus=not-a-status')
      .set('authorization', `Bearer ${platformToken}`)
      .expect(400);
    const operations = await request(server)
      .get(
        `/payments/reconciliation/coverage?tenantId=${fixture.tenantId}&coverageStatus=complete&limit=10`,
      )
      .set('authorization', `Bearer ${platformToken}`)
      .expect(200);
    const projected = operations.body.projections.find(
      (entry: { orderId?: string }) => entry.orderId === fixture.orderId,
    );
    expect(projected).toEqual(
      expect.objectContaining({
        orderId: fixture.orderId,
        tenantId: fixture.tenantId,
        coverageStatus: 'complete',
        amountDue: initiated.amount,
        amountCovered: initiated.amount,
      }),
    );

    const order = await prisma.order.findUniqueOrThrow({ where: { id: fixture.orderId } });
    expect(order.status).toBe(fixture.orderStatus);

    const secondRun = await runReconciliation();
    expect(
      secondRun.body.items.some(
        (entry: { paymentId?: string }) => entry.paymentId === initiated.paymentId,
      ),
    ).toBe(false);

    await prisma.paymentCoverageProjection.delete({
      where: { orderId: fixture.orderId },
    });
    const repairRun = await runReconciliation();
    const repairItem = repairRun.body.items.find(
      (entry: { targetType?: string; orderId?: string }) =>
        entry.targetType === 'coverage_projection' && entry.orderId === fixture.orderId,
    );
    expect(repairItem).toEqual(expect.objectContaining({ outcome: 'reconciled' }));
    const repairedProjection = await prisma.paymentCoverageProjection.findUniqueOrThrow({
      where: { orderId: fixture.orderId },
    });
    expect(repairedProjection.coverageStatus).toBe('complete');
    expect(Number(repairedProjection.amountCoveredMinor)).toBe(initiated.amount.amountMinor);
  });

  it('reconciles a failed payment session without creating escrow', async () => {
    const fixture = await createOrderFixture(250);
    const key = `recon-session-${ulid()}`;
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
    const reference = initiated.body.providerReference as string;
    verificationBehavior.set(reference, { providerStatus: 'FAILED' });

    const result = await runReconciliation();
    const item = result.body.items.find(
      (entry: { paymentSessionId?: string }) =>
        entry.paymentSessionId === initiated.body.paymentSessionId,
    );
    expect(item).toEqual(
      expect.objectContaining({
        targetType: 'payment_session',
        outcome: 'reconciled',
        paymentStatus: 'failed',
        providerReference: reference,
      }),
    );

    const session = await prisma.paymentSession.findUniqueOrThrow({
      where: { id: initiated.body.paymentSessionId },
    });
    expect(session.status).toBe('failed');
    const payments = await prisma.payment.findMany({
      where: { paymentSessionId: session.id },
    });
    expect(payments).toHaveLength(1);
    expect(payments[0].status).toBe('failed');
    expect(
      await prisma.paymentEscrowControl.count({
        where: { paymentSessionId: session.id },
      }),
    ).toBe(0);

    const projection = await prisma.paymentCoverageProjection.findUniqueOrThrow({
      where: { orderId: fixture.orderId },
    });
    expect(projection.coverageStatus).toBe('insufficient');
    expect(Number(projection.amountCoveredMinor)).toBe(0);

    const coverage = await request(server)
      .get(`/payments/coverage/order/${fixture.orderId}`)
      .set('x-cart-session', fixture.token)
      .expect(200);
    expect(coverage.body.coverageStatus).toBe('insufficient');
  });

  it('repairs interrupted escrow release after immutable buyer receipt confirmation', async () => {
    const fixture = await createOrderFixture(210);
    const key = `recon-receipt-escrow-${ulid()}`;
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
    verificationBehavior.set(initiated.body.providerReference, { providerStatus: 'SUCCESS' });

    await runReconciliation();
    const escrow = await prisma.paymentEscrowControl.findFirstOrThrow({
      where: { paymentSessionId: initiated.body.paymentSessionId },
    });
    expect(escrow.status).toBe('in_escrow');

    const order = await prisma.order.findUniqueOrThrow({ where: { id: fixture.orderId } });
    await prisma.buyerReceiptConfirmation.create({
      data: {
        id: ulid(),
        orderId: order.id,
        tenantId: order.tenantId,
        customerId: order.customerId,
        note: 'test harness simulates a confirmation written before a process crash',
      },
    });

    const repairRun = await runReconciliation();
    const repairItem = repairRun.body.items.find(
      (entry: { targetType?: string; orderId?: string }) =>
        entry.targetType === 'escrow_resolution' && entry.orderId === fixture.orderId,
    );
    expect(repairItem).toEqual(expect.objectContaining({ outcome: 'reconciled' }));

    const released = await prisma.paymentEscrowControl.findUniqueOrThrow({
      where: { id: escrow.id },
    });
    expect(released.status).toBe('released');
    expect(released.resolution).toBe('released_to_tenant');
    expect(released.resolutionReason).toBe('fulfillment_completed');

    const secondRepairRun = await runReconciliation();
    expect(
      secondRepairRun.body.items.some(
        (entry: { targetType?: string; orderId?: string }) =>
          entry.targetType === 'escrow_resolution' && entry.orderId === fixture.orderId,
      ),
    ).toBe(false);
  });

  it('reconciles a timed-out attempt to late definitive success without rewriting attempt history', async () => {
    const fixture = await createOrderFixture(175);
    const initiated = await initiateDirectPayment(fixture);
    await prisma.paymentAttempt.update({
      where: { id: initiated.paymentAttemptId },
      data: {
        status: 'timeout',
        failureReason: 'Provider timed out before a definitive outcome',
        completedAt: new Date(),
      },
    });
    verificationBehavior.set(initiated.providerReference, { providerStatus: 'SUCCESS' });

    const result = await runReconciliation();
    const item = result.body.items.find(
      (entry: { paymentId?: string }) => entry.paymentId === initiated.paymentId,
    );
    expect(item).toEqual(
      expect.objectContaining({ outcome: 'reconciled', paymentStatus: 'succeeded' }),
    );

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: initiated.paymentId },
      include: { attempts: true },
    });
    expect(payment.status).toBe('succeeded');
    expect(payment.attempts[0].status).toBe('timeout');
    expect(payment.attempts[0].failureReason).toContain('timed out');

    const coverage = await request(server)
      .get(`/payments/coverage/order/${fixture.orderId}`)
      .set('x-cart-session', fixture.token)
      .expect(200);
    expect(coverage.body.coverageStatus).toBe('complete');
  });

  it('skips providers without server-side verification instead of inferring outcome', async () => {
    const fixture = await createOrderFixture(90);
    const key = `recon-sandbox-${ulid()}`;
    const initiated = await request(server)
      .post('/payments/intents')
      .set('x-cart-session', fixture.token)
      .set('idempotency-key', key)
      .send({
        orderId: fixture.orderId,
        tenantId: fixture.tenantId,
        method: 'mobile_money',
        provider: 'sandbox',
        idempotencyKey: key,
      })
      .expect(201);

    const result = await request(server)
      .post('/payments/reconciliation/run')
      .set('authorization', `Bearer ${platformToken}`)
      .send({ olderThanMinutes: 0, limit: 100, provider: 'sandbox' })
      .expect(201);
    const item = result.body.items.find(
      (entry: { paymentId?: string }) => entry.paymentId === initiated.body.paymentId,
    );
    expect(item).toEqual(
      expect.objectContaining({
        outcome: 'skipped',
        provider: 'sandbox',
        paymentId: initiated.body.paymentId,
      }),
    );

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: initiated.body.paymentId },
    });
    expect(payment.status).toBe('processing');
  });

  it('reprocesses an interrupted provider inbox row before scanning payment state', async () => {
    const fixture = await createOrderFixture(110);
    const key = `recon-inbox-${ulid()}`;
    const initiated = await request(server)
      .post('/payments/intents')
      .set('x-cart-session', fixture.token)
      .set('idempotency-key', key)
      .send({
        orderId: fixture.orderId,
        tenantId: fixture.tenantId,
        method: 'mobile_money',
        provider: 'sandbox',
        idempotencyKey: key,
      })
      .expect(201);

    const envelope = {
      provider: 'sandbox',
      providerEventId: `evt-interrupted-${ulid()}`,
      eventType: 'payment.failed',
      occurredAt: new Date().toISOString(),
      paymentId: initiated.body.paymentId,
      paymentAttemptId: initiated.body.paymentAttemptId,
      providerReference: initiated.body.providerReference,
      payload: { reason: 'interrupted_processing_fixture' },
    };
    const inbox = await prisma.paymentProviderEvent.create({
      data: {
        id: ulid(),
        provider: 'sandbox',
        providerEventId: envelope.providerEventId,
        eventType: envelope.eventType,
        occurredAt: new Date(envelope.occurredAt),
        rawPayload: envelope,
        paymentId: initiated.body.paymentId,
        paymentAttemptId: initiated.body.paymentAttemptId,
      },
    });
    expect(inbox.processingStatus).toBe('received');

    const result = await request(server)
      .post('/payments/reconciliation/run')
      .set('authorization', `Bearer ${platformToken}`)
      .send({ olderThanMinutes: 0, limit: 100, provider: 'sandbox' })
      .expect(201);
    const item = result.body.items.find(
      (entry: { providerEventId?: string }) => entry.providerEventId === envelope.providerEventId,
    );
    expect(item).toEqual(
      expect.objectContaining({
        targetType: 'provider_event',
        outcome: 'reconciled',
        paymentStatus: 'failed',
        paymentId: initiated.body.paymentId,
      }),
    );

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: initiated.body.paymentId },
      include: { attempts: true },
    });
    expect(payment.status).toBe('failed');
    expect(payment.attempts[0].status).toBe('failed');
    const reprocessed = await prisma.paymentProviderEvent.findUniqueOrThrow({
      where: { id: inbox.id },
    });
    expect(reprocessed.processingStatus).toBe('processed');
  });

  it('preserves pending payments and rejects mismatched verification evidence', async () => {
    const pendingFixture = await createOrderFixture(100);
    const pendingPayment = await initiateDirectPayment(pendingFixture);
    verificationBehavior.set(pendingPayment.providerReference, { providerStatus: 'PENDING' });

    const mismatchedFixture = await createOrderFixture(200);
    const mismatchedPayment = await initiateDirectPayment(mismatchedFixture);
    verificationBehavior.set(mismatchedPayment.providerReference, {
      providerStatus: 'SUCCESS',
      amountDelta: 1,
    });

    const result = await runReconciliation();
    const pendingItem = result.body.items.find(
      (entry: { paymentId?: string }) => entry.paymentId === pendingPayment.paymentId,
    );
    const mismatchedItem = result.body.items.find(
      (entry: { paymentId?: string }) => entry.paymentId === mismatchedPayment.paymentId,
    );
    expect(pendingItem).toEqual(expect.objectContaining({ outcome: 'pending' }));
    expect(mismatchedItem).toEqual(expect.objectContaining({ outcome: 'mismatched' }));

    for (const paymentId of [pendingPayment.paymentId, mismatchedPayment.paymentId]) {
      const payment = await prisma.payment.findUniqueOrThrow({
        where: { id: paymentId },
        include: { attempts: true },
      });
      expect(payment.status).toBe('processing');
      expect(payment.attempts[0].status).toBe('processing');
      expect(
        await prisma.paymentProviderEvent.count({
          where: { paymentId, eventType: { in: ['payment.succeeded', 'payment.failed'] } },
        }),
      ).toBe(0);
    }
  });

  it('coordinates concurrent automatic reconciliation workers with a database advisory lock', async () => {
    const prismaService = app.get(PrismaService);
    const reconciliation = app.get(PaymentReconciliationService);
    const firstWorker = app.get(PaymentReconciliationScheduler);
    const secondWorker = new PaymentReconciliationScheduler(prismaService, reconciliation);
    const response = {
      scanned: 0,
      reconciled: 0,
      pending: 0,
      mismatched: 0,
      skipped: 0,
      duplicates: 0,
      errors: 0,
      items: [],
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    };
    const runSpy = vi.spyOn(reconciliation, 'run').mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return response;
    });

    const [first, second] = await Promise.all([
      firstWorker.runWithDistributedLock(),
      secondWorker.runWithDistributedLock(),
    ]);

    expect(runSpy).toHaveBeenCalledTimes(1);
    expect([first, second].filter((value) => value !== undefined)).toHaveLength(1);
    runSpy.mockRestore();
  });
});
