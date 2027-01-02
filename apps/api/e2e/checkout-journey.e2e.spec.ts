import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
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

/**
 * Persistent guest purchase-journey boundary coverage.
 *
 * Exercises the real HTTP path end to end: guest possession session →
 * server cart sync → validation → bulk checkout → inventory-backed order.
 * A second scenario proves catalog drift is reported explicitly rather
 * than silently accepted.
 */
describe('Guest checkout journey E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let prisma: PrismaClient;
  let restrictedPrisma: PrismaClient;

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('DATABASE_URL/SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    prisma = createPrismaClient(adminDatabaseUrl);
    restrictedPrisma = createPrismaClient(restrictedDatabaseUrl);
    await prisma.$connect();
    await restrictedPrisma.$connect();

    // The application under test uses the restricted application role while
    // fixtures/assertions use the privileged migration role.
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
    await restrictedPrisma.$disconnect();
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

  async function seedPurchasableVariant(price: number, stock: number) {
    await ensureProductStatuses();
    const tenantId = ulid();
    const productId = ulid();
    const variantId = ulid();
    const inventoryId = ulid();

    await prisma.tenant.create({
      data: { id: tenantId, name: `E2E Seller ${tenantId.slice(-6)}` },
    });
    await prisma.product.create({
      data: {
        id: productId,
        tenantId,
        status: 'published',
        slug: `e2e-product-${productId.slice(-8).toLowerCase()}`,
        name: 'E2E Brake Pads',
        description: 'Checkout journey fixture',
        publishedAt: new Date(),
      },
    });
    await prisma.variant.create({
      data: {
        id: variantId,
        productId,
        tenantId,
        sku: `E2E-${variantId.slice(-8)}`,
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

    return { tenantId, productId, variantId, inventoryId };
  }

  async function createGuestSession(): Promise<string> {
    const response = await request(server).post('/carts/session').expect(200);
    expect(response.body.type).toBe('guest');
    expect(typeof response.body.sessionToken).toBe('string');
    return response.body.sessionToken;
  }

  async function getCheckoutQuote(token: string): Promise<any> {
    const response = await request(server)
      .get('/checkout/quote')
      .set('x-cart-session', token)
      .expect(200);
    expect(response.body.quoteFingerprint).toMatch(/^[a-f0-9]{64}$/);
    return response.body;
  }

  it('completes a guest checkout and backs the order with reserved inventory', async () => {
    const fixture = await seedPurchasableVariant(1250, 5);
    const token = await createGuestSession();

    const sync = await request(server)
      .put('/carts/lines')
      .set('x-cart-session', token)
      .send({ lines: [{ variantId: fixture.variantId, quantity: 1 }] })
      .expect(200);
    expect(sync.body.outcomes).toEqual([
      expect.objectContaining({ variantId: fixture.variantId, outcome: 'synced' }),
    ]);
    expect(sync.body.cart.checkoutReady).not.toBe(false);

    const validation = await request(server)
      .get('/carts/validate')
      .set('x-cart-session', token)
      .expect(200);
    expect(validation.body).toEqual(
      expect.objectContaining({ checkoutReady: true, hasLines: true }),
    );

    const quote = await getCheckoutQuote(token);
    expect(quote.totals).toEqual(
      expect.objectContaining({
        merchandiseSubtotalAmount: '1250.00',
        taxAmount: '163.04',
        shippingAmount: '50.00',
        totalAmount: '1300.00',
      }),
    );

    const checkout = await request(server)
      .post('/checkout')
      .set('x-cart-session', token)
      .set('idempotency-key', `e2e-${ulid()}`)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: quote.quoteFingerprint,
      })
      .expect(201);

    expect(checkout.body.orders).toHaveLength(1);
    const order = checkout.body.orders[0];
    expect(order.items[0].tenantId).toBe(fixture.tenantId);
    expect(order.items).toHaveLength(1);
    expect(order.items[0].inventoryReservationId).toBeTruthy();
    expect(order.totals).toEqual(
      expect.objectContaining({
        subtotalAmount: '1250.00',
        taxAmount: '163.04',
        shippingAmount: '50.00',
        totalAmount: '1300.00',
      }),
    );

    const inventory = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: fixture.inventoryId },
    });
    expect(inventory.reservedQuantity).toBe(1);

    const reservation = await prisma.inventoryReservation.findUniqueOrThrow({
      where: { id: order.items[0].inventoryReservationId },
    });
    expect(reservation.status).toBe('active');
    expect(reservation.quantity).toBe(1);

    await restrictedPrisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.actor_kind', 'customer', true)`;
      await tx.$executeRaw`SELECT set_config('app.current_customer_id', 'guest:unrelated', true)`;
      expect(await tx.inventoryItem.count({ where: { id: fixture.inventoryId } })).toBe(0);
      expect(
        await tx.inventoryItem.updateMany({
          where: { id: fixture.inventoryId },
          data: { reservedQuantity: 99 },
        }),
      ).toEqual({ count: 0 });
    });
  });

  it('quotes exactly what conversion charges, VAT never double-counted', async () => {
    const fixture = await seedPurchasableVariant(1250, 5);
    const token = await createGuestSession();

    await request(server)
      .put('/carts/lines')
      .set('x-cart-session', token)
      .send({ lines: [{ variantId: fixture.variantId, quantity: 1 }] })
      .expect(200);

    const quote = await request(server)
      .get('/checkout/quote')
      .set('x-cart-session', token)
      .expect(200);

    expect(quote.body.carts).toHaveLength(1);
    const cart = quote.body.carts[0];
    expect(cart.merchandiseSubtotalAmount).toBe('1250.00');
    expect(cart.taxAmount).toBe('163.04');
    expect(cart.shippingAmount).toBe('50.00');
    expect(cart.totalAmount).toBe('1300.00');
    expect(quote.body.totals.totalAmount).toBe('1300.00');
    expect(quote.body.totals.lineCount).toBe(1);

    // Conversion must charge exactly what the quote displayed, and only
    // against the fingerprint the customer reviewed.
    const checkout = await request(server)
      .post('/checkout')
      .set('x-cart-session', token)
      .set('idempotency-key', `e2e-quote-${ulid()}`)
      .send({
        shippingAddress: address,
        billingAddress: address,
        quoteFingerprint: quote.body.quoteFingerprint,
      })
      .expect(201);

    const order = checkout.body.orders[0];
    expect(order.totals.subtotalAmount).toBe('1250.00');
    expect(order.totals.taxAmount).toBe('163.04');
    expect(order.totals.shippingAmount).toBe('50.00');
    expect(order.totals.totalAmount).toBe('1300.00');

    const persisted = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(persisted.totalItems).toBe(1);
  });

  it('quotes per-order delivery fees across sellers', async () => {
    const first = await seedPurchasableVariant(500, 5);
    const second = await seedPurchasableVariant(300, 5);
    const token = await createGuestSession();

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

    expect(quote.body.carts).toHaveLength(2);
    // Two orders — two delivery fees of 50 each.
    expect(quote.body.totals.shippingAmount).toBe('100.00');
    expect(quote.body.totals.totalAmount).toBe('900.00');
  });

  it('reports price and stock drift explicitly without mutating the cart', async () => {
    const fixture = await seedPurchasableVariant(250, 5);
    const token = await createGuestSession();

    await request(server)
      .put('/carts/lines')
      .set('x-cart-session', token)
      .send({ lines: [{ variantId: fixture.variantId, quantity: 2 }] })
      .expect(200);

    await prisma.variant.update({
      where: { id: fixture.variantId },
      data: { attributes: { price: 275, stock: 1 } },
    });
    await prisma.inventoryItem.update({
      where: { id: fixture.inventoryId },
      data: { onHandQuantity: 1 },
    });

    const validation = await request(server)
      .get('/carts/validate')
      .set('x-cart-session', token)
      .expect(200);

    expect(validation.body.checkoutReady).toBe(false);
    expect(validation.body.lines).toHaveLength(1);
    expect(validation.body.lines[0]).toEqual(
      expect.objectContaining({
        variantId: fixture.variantId,
        status: 'insufficient_stock',
        currentPrice: '275.00',
        currentStock: 1,
      }),
    );
    expect(validation.body.lines[0].issues.join(' ')).toContain('price changed');
    expect(validation.body.lines[0].issues.join(' ')).toContain('only 1 in stock');

    const cartItem = await prisma.cartItem.findFirstOrThrow({
      where: { catalogVariantId: fixture.variantId },
    });
    expect(cartItem.observedUnitPrice).toBe('250.00');
  });

  it('blocks checkout under drift and commits only after explicit re-confirmation', async () => {
    const fixture = await seedPurchasableVariant(250, 5);
    const token = await createGuestSession();

    await request(server)
      .put('/carts/lines')
      .set('x-cart-session', token)
      .send({ lines: [{ variantId: fixture.variantId, quantity: 2 }] })
      .expect(200);

    // Drift: price moves and stock drops below the requested quantity.
    await prisma.variant.update({
      where: { id: fixture.variantId },
      data: { attributes: { price: 275, stock: 1 } },
    });
    await prisma.inventoryItem.update({
      where: { id: fixture.inventoryId },
      data: { onHandQuantity: 1 },
    });

    // Checkout against the drifted cart must not create an order.
    const originalQuote = await getCheckoutQuote(token);
    const rejected = await request(server)
      .post('/checkout')
      .set('x-cart-session', token)
      .set('idempotency-key', `e2e-drift-${ulid()}`)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: originalQuote.quoteFingerprint,
      });
    expect(rejected.status).not.toBe(201);
    expect(
      await prisma.order.count({ where: { tenantId: fixture.tenantId } }),
      'drifted checkout must not create an order',
    ).toBe(0);

    // Explicit reconciliation: the customer re-confirms the line at the
    // reduced availability; only now may checkout commit.
    const resync = await request(server)
      .put('/carts/lines')
      .set('x-cart-session', token)
      .send({ lines: [{ variantId: fixture.variantId, quantity: 1 }] })
      .expect(200);
    expect(resync.body.cart.checkoutReady).not.toBe(false);

    const validation = await request(server)
      .get('/carts/validate')
      .set('x-cart-session', token)
      .expect(200);
    expect(validation.body.checkoutReady).toBe(true);

    const stale = await request(server)
      .post('/checkout')
      .set('x-cart-session', token)
      .set('idempotency-key', `e2e-stale-${ulid()}`)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: originalQuote.quoteFingerprint,
      })
      .expect(409);
    expect(stale.body.message).toMatch(/quote|review|changed/i);
    expect(await prisma.order.count({ where: { tenantId: fixture.tenantId } })).toBe(0);

    const reconfirmedQuote = await getCheckoutQuote(token);
    expect(reconfirmedQuote.quoteFingerprint).not.toBe(originalQuote.quoteFingerprint);

    const checkout = await request(server)
      .post('/checkout')
      .set('x-cart-session', token)
      .set('idempotency-key', `e2e-reconciled-${ulid()}`)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: reconfirmedQuote.quoteFingerprint,
      })
      .expect(201);
    expect(checkout.body.orders).toHaveLength(1);
    expect(checkout.body.orders[0].items[0].quantity).toBe(1);
    // The committed price reflects the re-confirmed drifted catalog truth,
    // not the originally observed price.
    expect(checkout.body.orders[0].items[0].unitPrice).toBe('275.00');
  });

  it('replays an identical checkout without duplicating the commitment', async () => {
    const fixture = await seedPurchasableVariant(250, 5);
    const token = await createGuestSession();
    const idempotencyKey = `e2e-replay-${ulid()}`;

    await request(server)
      .put('/carts/lines')
      .set('x-cart-session', token)
      .send({ lines: [{ variantId: fixture.variantId, quantity: 1 }] })
      .expect(200);

    const quote = await getCheckoutQuote(token);
    const first = await request(server)
      .post('/checkout')
      .set('x-cart-session', token)
      .set('idempotency-key', idempotencyKey)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: quote.quoteFingerprint,
      })
      .expect(201);

    const replay = await request(server)
      .post('/checkout')
      .set('x-cart-session', token)
      .set('idempotency-key', idempotencyKey)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: quote.quoteFingerprint,
      });

    expect([200, 201]).toContain(replay.status);
    expect(replay.body.orders).toHaveLength(1);
    expect(replay.body.orders[0].id).toBe(first.body.orders[0].id);
    expect(await prisma.order.count({ where: { tenantId: fixture.tenantId } })).toBe(1);
    expect(await prisma.orderItem.count({ where: { tenantId: fixture.tenantId } })).toBe(1);

    const inventory = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: fixture.inventoryId },
    });
    expect(inventory.reservedQuantity).toBe(1);
  });
  it('requires quote confirmation before any order is created', async () => {
    const fixture = await seedPurchasableVariant(1250, 5);
    const token = await createGuestSession();

    await request(server)
      .put('/carts/lines')
      .set('x-cart-session', token)
      .send({ lines: [{ variantId: fixture.variantId, quantity: 1 }] })
      .expect(200);

    const idempotencyKey = `e2e-missing-quote-${ulid()}`;
    const response = await request(server)
      .post('/checkout')
      .set('x-cart-session', token)
      .set('idempotency-key', idempotencyKey)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'cash_on_delivery',
      })
      .expect(400);

    expect(response.body.message).toMatch(/quote|review/i);
    expect(await prisma.order.count({ where: { tenantId: fixture.tenantId } })).toBe(0);
    const inventory = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: fixture.inventoryId },
    });
    expect(inventory.reservedQuantity).toBe(0);

    // Validation happens before the bulk operation is marked processing, so
    // the client can correct the same logical checkout attempt safely.
    const quote = await getCheckoutQuote(token);
    const corrected = await request(server)
      .post('/checkout')
      .set('x-cart-session', token)
      .set('idempotency-key', idempotencyKey)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: quote.quoteFingerprint,
      })
      .expect(201);
    expect(corrected.body.orders).toHaveLength(1);
  });

  it('accepts the reviewed aggregate quote on the single-cart checkout path', async () => {
    const fixture = await seedPurchasableVariant(1250, 5);
    const token = await createGuestSession();

    const sync = await request(server)
      .put('/carts/lines')
      .set('x-cart-session', token)
      .send({ lines: [{ variantId: fixture.variantId, quantity: 1 }] })
      .expect(200);
    expect(sync.body.outcomes).toEqual([
      expect.objectContaining({ variantId: fixture.variantId, outcome: 'synced' }),
    ]);

    const quote = await getCheckoutQuote(token);
    expect(quote.carts).toHaveLength(1);
    const cartId = quote.carts[0].cartId;

    const checkout = await request(server)
      .post(`/checkout/${cartId}`)
      .set('x-cart-session', token)
      .set('idempotency-key', `e2e-single-cart-${ulid()}`)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: quote.quoteFingerprint,
      })
      .expect(201);

    expect(checkout.body.totals).toEqual(
      expect.objectContaining({
        subtotalAmount: '1250.00',
        taxAmount: '163.04',
        shippingAmount: '50.00',
        totalAmount: '1300.00',
      }),
    );
  });

  it('quotes and persists shipping per seller in a multi-merchant checkout', async () => {
    const first = await seedPurchasableVariant(1250, 5);
    const second = await seedPurchasableVariant(1250, 5);
    const token = await createGuestSession();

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

    const quote = await getCheckoutQuote(token);
    expect(quote.carts).toHaveLength(2);
    expect(quote.carts.every((cart: any) => cart.totalAmount === '1300.00')).toBe(true);
    expect(quote.totals).toEqual(
      expect.objectContaining({
        merchandiseSubtotalAmount: '2500.00',
        shippingAmount: '100.00',
        totalAmount: '2600.00',
      }),
    );

    const checkout = await request(server)
      .post('/checkout')
      .set('x-cart-session', token)
      .set('idempotency-key', `e2e-multimerchant-${ulid()}`)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: quote.quoteFingerprint,
      })
      .expect(201);

    expect(checkout.body.orders).toHaveLength(2);
    expect(checkout.body.orders.map((order: any) => order.totals.totalAmount).sort()).toEqual([
      '1300.00',
      '1300.00',
    ]);
    const tenantIds = checkout.body.orders.map((order: any) => order.items[0].tenantId).sort();
    expect(tenantIds).toEqual([first.tenantId, second.tenantId].sort());
  });

  it('converges a partial multi-merchant conversion on retry without duplicating orders', async () => {
    // Multi-cart checkout converts one cart per tenant in a sequential loop
    // of independent transactions, so a mid-loop failure leaves a committed
    // subset. The documented contract is convergent retry: the failed cart
    // converts on retry while the committed cart is never replayed into a
    // duplicate order. This test forces the split outcome deterministically
    // by exhausting the second merchant's stock between quote and checkout.
    const first = await seedPurchasableVariant(1250, 5);
    const second = await seedPurchasableVariant(1250, 5);
    const token = await createGuestSession();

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

    const quote = await getCheckoutQuote(token);
    expect(quote.carts).toHaveLength(2);

    // Exhaust the second merchant's availability behind the reviewer's back:
    // the atomic reservation guard then fails for that tenant mid-loop.
    await prisma.inventoryItem.update({
      where: { id: second.inventoryId },
      data: { onHandQuantity: 0 },
    });

    const idempotencyKey = `e2e-partial-${ulid()}`;
    await request(server)
      .post('/checkout')
      .set('x-cart-session', token)
      .set('idempotency-key', idempotencyKey)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: quote.quoteFingerprint,
      })
      .expect((res) => {
        expect(res.status).toBeGreaterThanOrEqual(400);
      });

    // The conversion loop is per-tenant and unordered: the failing cart may
    // run first (zero survivors) or second (one survivor). Assert the subset
    // contract — at most one order committed, and only carts whose tenant
    // still has stock could have converted.
    const survivingOrders = await prisma.order.findMany({
      where: { tenantId: { in: [first.tenantId, second.tenantId] } },
      select: { id: true, tenantId: true, status: true },
    });
    expect(survivingOrders.length).toBeLessThanOrEqual(1);
    expect(survivingOrders.every((o) => o.tenantId === first.tenantId)).toBe(true);

    // Restore availability and retry with the same bulk idempotency key after
    // re-reviewing the drifted quote (now a single remaining cart).
    await prisma.inventoryItem.update({
      where: { id: second.inventoryId },
      data: { onHandQuantity: 5 },
    });
    const retryQuote = await getCheckoutQuote(token);
    expect(retryQuote.carts).toHaveLength(2 - survivingOrders.length);
    expect(retryQuote.carts.map((c: any) => c.tenantId)).toContain(second.tenantId);

    const retry = await request(server)
      .post('/checkout')
      .set('x-cart-session', token)
      .set('idempotency-key', idempotencyKey)
      .send({
        shippingAddress: address,
        billingAddress: address,
        paymentMethodId: 'cash_on_delivery',
        quoteFingerprint: retryQuote.quoteFingerprint,
      })
      .expect(201);

    expect(retry.body.orders).toHaveLength(2 - survivingOrders.length);
    const allOrders = await prisma.order.findMany({
      where: { tenantId: { in: [first.tenantId, second.tenantId] } },
      select: { id: true, tenantId: true },
    });
    expect(allOrders).toHaveLength(2);
    expect(new Set(allOrders.map((o) => o.tenantId))).toEqual(
      new Set([first.tenantId, second.tenantId]),
    );
    for (const survivor of survivingOrders) {
      expect(allOrders.map((o) => o.id)).toContain(survivor.id);
      expect(retry.body.orders.map((o: any) => o.id)).not.toContain(survivor.id);
    }
  });
});
