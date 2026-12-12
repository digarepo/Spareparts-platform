/**
 * Guest-to-account conversion integration tests over real HTTP, PostgreSQL,
 * the restricted application role, SECURITY DEFINER conversion functions, RLS,
 * cookie transport, and CSRF enforcement.
 */
import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { generateULID } from '@spareparts/contracts';
import { CustomerModule } from '../customer.module';
import { CartsModule } from '../../carts/carts.module';
import { RedisModule } from '../../../redis/redis.module';
import { MailService } from '../../../mail/mail.service';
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
const ACCESS_COOKIE = 'spareparts_customer_access';
const REFRESH_COOKIE = 'spareparts_customer_refresh';
const CSRF_COOKIE = 'spareparts_customer_csrf';

function cookieHeader(parts: Record<string, string | undefined>): string {
  return [
    parts.access ? `${ACCESS_COOKIE}=${parts.access}` : null,
    parts.refresh ? `${REFRESH_COOKIE}=${parts.refresh}` : null,
    parts.csrf ? `${CSRF_COOKIE}=${parts.csrf}` : null,
  ]
    .filter(Boolean)
    .join('; ');
}

function parseCookies(res: request.Response): Record<string, string | undefined> {
  const result: Record<string, string | undefined> = {};
  const header = res.headers['set-cookie'];
  for (const entry of Array.isArray(header) ? header : header ? [header] : []) {
    const [pair] = entry.split(';');
    const eq = pair.indexOf('=');
    result[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
  }
  return {
    access: result[ACCESS_COOKIE],
    refresh: result[REFRESH_COOKIE],
    csrf: result[CSRF_COOKIE],
  };
}

describe('Guest-to-account conversion (real HTTP + RLS)', () => {
  let app: INestApplication;
  let admin: PrismaClient;
  let restricted: PrismaClient;
  let tenantA: string;
  let tenantB: string;

  async function register(email: string, cookie = false) {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email,
        password: PASSWORD,
        scopeCode: 'customer',
        ...(cookie ? { credentialTransport: 'cookie' } : {}),
      });
    expect(res.status).toBe(201);
    return res;
  }

  async function verifiedCustomer(label: string) {
    const email = `${label}-${RUN}-${generateULID().toLowerCase()}@example.com`;
    const res = await register(email);
    const identityId = res.body.user.identityId as string;
    await admin.identity.update({
      where: { id: identityId },
      data: { emailVerifiedAt: new Date() },
    });
    const identity = await admin.identity.findUniqueOrThrow({ where: { id: identityId } });
    return {
      email: identity.email,
      token: res.body.accessToken as string,
      accountId: res.body.user.accountId as string,
      identityId,
    };
  }

  async function createGuestSession() {
    const res = await request(app.getHttpServer()).post('/carts/session').send({});
    expect(res.status).toBe(200);
    expect(res.body.type).toBe('guest');
    const token = res.body.sessionToken as string;
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const row = await admin.guestSession.findUniqueOrThrow({ where: { tokenHash } });
    return { token, guestCustomerId: row.customerId, sessionId: row.id };
  }

  async function createCartLine(
    cartId: string,
    customerId: string,
    tenantId: string,
    variantId: string,
    quantity: number,
    unitPrice: string,
    capturedAt: Date,
  ) {
    return await admin.cartItem.create({
      data: {
        id: `ci_${generateULID()}`,
        cartId,
        customerId,
        tenantId,
        catalogVariantId: variantId,
        quantity,
        observedUnitPrice: unitPrice,
        lineTotal: (Number(unitPrice) * quantity).toFixed(2),
        productName: `Product ${variantId}`,
        variantName: `Variant ${variantId}`,
        priceCapturedAt: capturedAt,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
  }

  async function createCart(customerId: string, tenantId: string, status = 'active') {
    return await admin.cart.create({
      data: {
        id: `cart_${generateULID()}`,
        customerId,
        tenantId,
        status,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
  }

  async function createOrder(params: {
    customerId: string;
    tenantId: string;
    contactEmail: string;
    withPayment?: boolean;
  }) {
    const id = `order_${generateULID()}`;
    const itemId = `oi_${generateULID()}`;
    const createdAt = new Date('2026-01-04T10:00:00.000Z');
    const updatedAt = new Date('2026-01-04T10:05:00.000Z');
    await admin.order.create({
      data: {
        id,
        customerId: params.customerId,
        tenantId: params.tenantId,
        status: 'pending',
        currency: 'ETB',
        subtotalAmount: '100.00',
        taxAmount: '15.00',
        shippingAmount: '0.00',
        totalAmount: '115.00',
        shippingAddress: { city: 'Addis Ababa', street: ' immutable shipping street' },
        billingAddress: { city: 'Addis Ababa', street: ' immutable billing street' },
        totalItems: 1,
        metadata: {
          contactEmail: params.contactEmail,
          paymentMethodId: 'payment-method-snapshot',
          nested: { keep: 'unchanged' },
        },
        createdAt,
        updatedAt,
      },
    });
    await admin.orderItem.create({
      data: {
        id: itemId,
        orderId: id,
        customerId: params.customerId,
        tenantId: params.tenantId,
        catalogVariantId: `variant_${generateULID()}`,
        quantity: 2,
        unitPrice: '50.00',
        totalPrice: '100.00',
        productName: 'Immutable product',
        variantName: 'Immutable variant',
        variantAttributes: { size: 'M' },
        pricingMetadata: { priceCapturedAt: '2026-01-04T09:00:00.000Z' },
        createdAt,
      },
    });
    let paymentId: string | null = null;
    if (params.withPayment) {
      paymentId = `pay_${generateULID()}`;
      await admin.payment.create({
        data: {
          id: paymentId,
          orderId: id,
          tenantId: params.tenantId,
          customerId: params.customerId,
          currency: 'ETB',
          amountMinor: BigInt(11500),
          status: 'pending',
          provider: 'sandbox',
          metadata: { providerSnapshot: 'unchanged' },
          createdAt,
          updatedAt,
        },
      });
    }
    return { id, itemId, paymentId, createdAt, updatedAt };
  }

  beforeAll(async () => {
    admin = createPrismaClient(ADMIN_DATABASE_URL);
    restricted = createPrismaClient(TEST_DATABASE_URL);
    await admin.$connect();
    await restricted.$connect();

    const moduleRef = await Test.createTestingModule({
      imports: [CustomerModule, CartsModule, RedisModule],
    })
      .overrideProvider(MailService)
      .useValue({ send: vi.fn().mockResolvedValue({ status: 'queued', eventId: 'mail-event' }) })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();

    await admin.cartStatus.createMany({
      data: [
        {
          code: 'active',
          label: 'Active',
          isModifiable: true,
          isConvertible: true,
          isDeleted: false,
        },
        {
          code: 'deleted',
          label: 'Deleted',
          isModifiable: false,
          isConvertible: false,
          isDeleted: true,
        },
      ],
      skipDuplicates: true,
    });
    await admin.orderStatus.createMany({
      data: [
        {
          code: 'pending',
          label: 'Pending',
          isModifiable: true,
          isTerminal: false,
          allowsAddressUpdates: true,
        },
      ],
      skipDuplicates: true,
    });

    tenantA = `tenant_${generateULID()}`;
    tenantB = `tenant_${generateULID()}`;
    await admin.tenant.createMany({
      data: [
        { id: tenantA, name: 'Conversion Tenant A', createdAt: new Date(), updatedAt: new Date() },
        { id: tenantB, name: 'Conversion Tenant B', createdAt: new Date(), updatedAt: new Date() },
      ],
    });
  });

  afterAll(async () => {
    await app?.close();
    await admin?.$disconnect();
    await restricted?.$disconnect();
    AuthContextManager.clearContext();
  });

  it('merges duplicate and multi-tenant guest cart lines without dropping quantity or rewriting order truth', async () => {
    const customer = await verifiedCustomer('cart-merge');
    const guest = await createGuestSession();
    const oldCapture = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const newerCapture = new Date(Date.now() - 60 * 60 * 1000);

    const targetCart = await createCart(customer.accountId, tenantA);
    await createCartLine(
      targetCart.id,
      customer.accountId,
      tenantA,
      'variant-shared',
      3,
      '110.00',
      oldCapture,
    );

    const guestCartA = await createCart(guest.guestCustomerId, tenantA);
    await createCartLine(
      guestCartA.id,
      guest.guestCustomerId,
      tenantA,
      'variant-shared',
      2,
      '100.00',
      newerCapture,
    );
    await createCartLine(
      guestCartA.id,
      guest.guestCustomerId,
      tenantA,
      'variant-unique',
      1,
      '25.00',
      newerCapture,
    );
    const guestCartB = await createCart(guest.guestCustomerId, tenantB);
    await createCartLine(
      guestCartB.id,
      guest.guestCustomerId,
      tenantB,
      'variant-other-tenant',
      4,
      '75.00',
      newerCapture,
    );

    const res = await request(app.getHttpServer())
      .post('/customer/guest-conversion/cart-merge')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('x-cart-session', guest.token)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'merged',
      mergedCartCount: 2,
      mergedLineCount: 3,
      combinedLineCount: 1,
      requiresValidation: true,
    });

    const shared = await admin.cartItem.findFirstOrThrow({
      where: { cartId: targetCart.id, catalogVariantId: 'variant-shared' },
    });
    expect(shared.quantity).toBe(5);
    expect(shared.observedUnitPrice).toBe('100.00');
    expect(shared.lineTotal).toBe('500.00');
    expect(shared.priceCapturedAt).toEqual(newerCapture);

    const unique = await admin.cartItem.findFirstOrThrow({
      where: { cartId: targetCart.id, catalogVariantId: 'variant-unique' },
    });
    expect(unique.customerId).toBe(customer.accountId);
    expect(unique.quantity).toBe(1);

    const sourceA = await admin.cart.findUniqueOrThrow({ where: { id: guestCartA.id } });
    expect(sourceA.status).toBe('deleted');
    expect(sourceA.customerId).toBe(guest.guestCustomerId);

    const transferredB = await admin.cart.findUniqueOrThrow({ where: { id: guestCartB.id } });
    expect(transferredB.customerId).toBe(customer.accountId);
    expect(transferredB.status).toBe('active');
    const transferredBItems = await admin.cartItem.findMany({ where: { cartId: guestCartB.id } });
    expect(transferredBItems).toHaveLength(1);
    expect(transferredBItems[0]!.customerId).toBe(customer.accountId);
    expect(transferredBItems[0]!.quantity).toBe(4);

    expect(
      await admin.cart.count({ where: { customerId: guest.guestCustomerId, status: 'active' } }),
    ).toBe(0);
    expect(
      await admin.cart.count({ where: { customerId: customer.accountId, status: 'active' } }),
    ).toBe(2);

    const audit = await admin.guestConversionAudit.findUniqueOrThrow({
      where: { id: res.body.claimReference },
    });
    expect(audit.operation).toBe('cart_merge');
    expect(audit.accountId).toBe(customer.accountId);
    expect(JSON.stringify(audit)).not.toContain(guest.token);
    expect(JSON.stringify(audit)).not.toContain(customer.email);

    const replay = await request(app.getHttpServer())
      .post('/customer/guest-conversion/cart-merge')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('x-cart-session', guest.token)
      .send({});
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({ status: 'noop', mergedCartCount: 0, mergedLineCount: 0 });

    const sharedAfterReplay = await admin.cartItem.findFirstOrThrow({
      where: { cartId: targetCart.id, catalogVariantId: 'variant-shared' },
    });
    expect(sharedAfterReplay.quantity).toBe(5);

    const otherCustomer = await verifiedCustomer('cart-cross-customer');
    const crossCustomer = await request(app.getHttpServer())
      .post('/customer/guest-conversion/cart-merge')
      .set('Authorization', `Bearer ${otherCustomer.token}`)
      .set('x-cart-session', guest.token)
      .send({});
    expect(crossCustomer.status).toBe(403);
  });

  it('fails closed without partial mutation when combined quantity exceeds the cart maximum', async () => {
    const customer = await verifiedCustomer('cart-overflow');
    const guest = await createGuestSession();
    const targetCart = await createCart(customer.accountId, tenantA);
    await createCartLine(
      targetCart.id,
      customer.accountId,
      tenantA,
      'variant-cap',
      990,
      '10.00',
      new Date(),
    );
    const guestCart = await createCart(guest.guestCustomerId, tenantA);
    await createCartLine(
      guestCart.id,
      guest.guestCustomerId,
      tenantA,
      'variant-cap',
      10,
      '10.00',
      new Date(),
    );

    const res = await request(app.getHttpServer())
      .post('/customer/guest-conversion/cart-merge')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('x-cart-session', guest.token)
      .send({});

    expect(res.status).toBe(409);
    expect((await admin.cart.findUniqueOrThrow({ where: { id: guestCart.id } })).customerId).toBe(
      guest.guestCustomerId,
    );
    expect((await admin.cart.findUniqueOrThrow({ where: { id: guestCart.id } })).status).toBe(
      'active',
    );
    expect(
      (await admin.cartItem.findFirstOrThrow({ where: { cartId: targetCart.id } })).quantity,
    ).toBe(990);
  });

  it('treats empty active guest carts as noop intent instead of a false merge', async () => {
    const customer = await verifiedCustomer('cart-empty-merge');
    const guest = await createGuestSession();
    const emptyCart = await createCart(guest.guestCustomerId, tenantA);

    const res = await request(app.getHttpServer())
      .post('/customer/guest-conversion/cart-merge')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('x-cart-session', guest.token)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'noop',
      mergedCartCount: 0,
      mergedLineCount: 0,
      combinedLineCount: 0,
    });
    const unchanged = await admin.cart.findUniqueOrThrow({ where: { id: emptyCart.id } });
    expect(unchanged.customerId).toBe(guest.guestCustomerId);
    expect(unchanged.status).toBe('active');
  });

  it('requires a persistent customer credential, rejects client-supplied account ids and wrong guest tokens', async () => {
    const customer = await verifiedCustomer('conversion-auth');
    const guest = await createGuestSession();

    const unauthenticated = await request(app.getHttpServer())
      .post('/customer/guest-conversion/cart-merge')
      .set('x-cart-session', guest.token)
      .send({});
    expect(unauthenticated.status).toBe(401);

    const wrongToken = await request(app.getHttpServer())
      .post('/customer/guest-conversion/cart-merge')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('x-cart-session', 'gst_wrong_token')
      .send({});
    expect(wrongToken.status).toBe(401);

    const missingGuestToken = await request(app.getHttpServer())
      .post('/customer/guest-conversion/cart-merge')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({});
    expect(missingGuestToken.status).toBe(401);

    const clientAccountId = await request(app.getHttpServer())
      .post('/customer/guest-conversion/cart-merge')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('x-cart-session', guest.token)
      .send({ accountId: customer.accountId });
    expect(clientAccountId.status).toBe(400);
  });

  it('claims only verified-email matching guest orders, preserves immutable snapshots, and replays idempotently', async () => {
    const customer = await verifiedCustomer('order-claim');
    const guest = await createGuestSession();
    const otherGuest = await createGuestSession();

    const eligible = await createOrder({
      customerId: guest.guestCustomerId,
      tenantId: tenantA,
      contactEmail: customer.email.toUpperCase(),
      withPayment: true,
    });
    const mismatched = await createOrder({
      customerId: guest.guestCustomerId,
      tenantId: tenantA,
      contactEmail: `other-${RUN}@example.com`,
    });
    const otherGuestOrder = await createOrder({
      customerId: otherGuest.guestCustomerId,
      tenantId: tenantB,
      contactEmail: customer.email,
    });

    const beforeOrder = await admin.order.findUniqueOrThrow({ where: { id: eligible.id } });
    const beforeItem = await admin.orderItem.findUniqueOrThrow({ where: { id: eligible.itemId } });
    const beforePayment = await admin.payment.findUniqueOrThrow({
      where: { id: eligible.paymentId! },
    });
    const visibleBeforeClaim = await restricted.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.actor_kind', 'customer', true)`;
      await tx.$executeRaw`SELECT set_config('app.current_customer_id', ${customer.accountId}, true)`;
      return await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM payments WHERE id = ${eligible.paymentId!}`;
    });
    expect(visibleBeforeClaim).toEqual([]);

    const res = await request(app.getHttpServer())
      .post('/customer/guest-conversion/order-claim')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('x-cart-session', guest.token)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'claimed',
      claimedOrderIds: [eligible.id],
      claimedOrderCount: 1,
      remainingEligibleCount: 0,
    });

    const afterOrder = await admin.order.findUniqueOrThrow({ where: { id: eligible.id } });
    const afterItem = await admin.orderItem.findUniqueOrThrow({ where: { id: eligible.itemId } });
    const afterPayment = await admin.payment.findUniqueOrThrow({
      where: { id: eligible.paymentId! },
    });

    expect(afterOrder.customerId).toBe(customer.accountId);
    expect(afterItem.customerId).toBe(customer.accountId);
    for (const field of [
      'tenantId',
      'status',
      'currency',
      'subtotalAmount',
      'taxAmount',
      'shippingAmount',
      'totalAmount',
      'shippingAddress',
      'billingAddress',
      'totalItems',
      'metadata',
      'createdAt',
      'updatedAt',
    ] as const) {
      expect(afterOrder[field]).toEqual(beforeOrder[field]);
    }
    for (const field of [
      'orderId',
      'tenantId',
      'catalogVariantId',
      'quantity',
      'unitPrice',
      'totalPrice',
      'productName',
      'variantName',
      'variantAttributes',
      'pricingMetadata',
      'createdAt',
    ] as const) {
      expect(afterItem[field]).toEqual(beforeItem[field]);
    }
    expect(afterPayment).toEqual(beforePayment);
    const visibleAfterClaim = await restricted.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.actor_kind', 'customer', true)`;
      await tx.$executeRaw`SELECT set_config('app.current_customer_id', ${customer.accountId}, true)`;
      return await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM payments WHERE id = ${eligible.paymentId!}`;
    });
    expect(visibleAfterClaim.map((row) => row.id)).toEqual([eligible.paymentId]);

    expect((await admin.order.findUniqueOrThrow({ where: { id: mismatched.id } })).customerId).toBe(
      guest.guestCustomerId,
    );
    expect(
      (await admin.order.findUniqueOrThrow({ where: { id: otherGuestOrder.id } })).customerId,
    ).toBe(otherGuest.guestCustomerId);

    const audit = await admin.guestConversionAudit.findUniqueOrThrow({
      where: { id: res.body.claimReference },
    });
    expect(audit.operation).toBe('order_claim');
    expect(audit.orderIds).toEqual([eligible.id]);
    expect(JSON.stringify(audit)).not.toContain(guest.token);
    expect(JSON.stringify(audit)).not.toContain(customer.email);

    const replay = await request(app.getHttpServer())
      .post('/customer/guest-conversion/order-claim')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('x-cart-session', guest.token)
      .send({});
    expect(replay.status).toBe(200);
    expect(replay.body.status).toBe('noop');
    expect(replay.body.claimedOrderIds).toEqual([]);
    expect(replay.body.alreadyClaimedOrderIds).toContain(eligible.id);

    const otherCustomer = await verifiedCustomer('order-cross-customer');
    const crossCustomer = await request(app.getHttpServer())
      .post('/customer/guest-conversion/order-claim')
      .set('Authorization', `Bearer ${otherCustomer.token}`)
      .set('x-cart-session', guest.token)
      .send({});
    expect(crossCustomer.status).toBe(403);
  });

  it('denies order claiming for unverified email and for authoritative contact-email mismatch', async () => {
    const unverifiedEmail = `unverified-${RUN}-${generateULID().toLowerCase()}@example.com`;
    const unverifiedRegistration = await register(unverifiedEmail);
    const unverifiedGuest = await createGuestSession();
    const unverifiedOrder = await createOrder({
      customerId: unverifiedGuest.guestCustomerId,
      tenantId: tenantA,
      contactEmail: unverifiedEmail,
    });

    const unverified = await request(app.getHttpServer())
      .post('/customer/guest-conversion/order-claim')
      .set('Authorization', `Bearer ${unverifiedRegistration.body.accessToken}`)
      .set('x-cart-session', unverifiedGuest.token)
      .send({});
    expect(unverified.status).toBe(403);
    expect(unverified.body.error.details).toEqual({ reason: 'email_unverified' });
    expect(
      (await admin.order.findUniqueOrThrow({ where: { id: unverifiedOrder.id } })).customerId,
    ).toBe(unverifiedGuest.guestCustomerId);
    const unverifiedAudit = await admin.guestConversionAudit.findFirstOrThrow({
      where: {
        accountId: unverifiedRegistration.body.user.accountId,
        operation: 'order_claim',
        outcome: 'failed',
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(unverifiedAudit.failureReason).toBe('email_unverified');
    expect(unverifiedAudit.guestSessionId).toBe(unverifiedGuest.sessionId);

    const mismatchCustomer = await verifiedCustomer('order-mismatch');
    const mismatchGuest = await createGuestSession();
    const mismatchOrder = await createOrder({
      customerId: mismatchGuest.guestCustomerId,
      tenantId: tenantA,
      contactEmail: `someone-else-${RUN}@example.com`,
    });
    const mismatch = await request(app.getHttpServer())
      .post('/customer/guest-conversion/order-claim')
      .set('Authorization', `Bearer ${mismatchCustomer.token}`)
      .set('x-cart-session', mismatchGuest.token)
      .send({});
    expect(mismatch.status).toBe(403);
    expect(mismatch.body.error.details).toEqual({ reason: 'contact_email_mismatch' });
    expect(
      (await admin.order.findUniqueOrThrow({ where: { id: mismatchOrder.id } })).customerId,
    ).toBe(mismatchGuest.guestCustomerId);
    const mismatchAudit = await admin.guestConversionAudit.findFirstOrThrow({
      where: { accountId: mismatchCustomer.accountId, operation: 'order_claim', outcome: 'failed' },
      orderBy: { createdAt: 'desc' },
    });
    expect(mismatchAudit.failureReason).toBe('contact_email_mismatch');
    expect(JSON.stringify(mismatchAudit)).not.toContain(mismatchCustomer.email);
  });

  it('enforces double-submit CSRF on cookie-authenticated conversion mutations', async () => {
    const email = `conversion-cookie-${RUN}-${generateULID().toLowerCase()}@example.com`;
    const registered = await register(email, true);
    const jar = parseCookies(registered);
    const guest = await createGuestSession();
    expect(jar.access).toBeTruthy();
    expect(jar.csrf).toBeTruthy();

    const missingCsrf = await request(app.getHttpServer())
      .post('/customer/guest-conversion/cart-merge')
      .set('Cookie', cookieHeader(jar))
      .set('x-cart-session', guest.token)
      .send({});
    expect(missingCsrf.status).toBe(403);

    const valid = await request(app.getHttpServer())
      .post('/customer/guest-conversion/cart-merge')
      .set('Cookie', cookieHeader(jar))
      .set('x-csrf-token', jar.csrf!)
      .set('x-cart-session', guest.token)
      .send({});
    expect(valid.status).toBe(200);
    expect(valid.body.status).toBe('noop');
  });
});
