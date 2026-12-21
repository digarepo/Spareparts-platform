/**
 * Server cart integration tests.
 *
 * Covers the storefront cart contract:
 * - line sync with server-derived tenant attribution and price snapshots
 * - per-line rejection outcomes (unpublished, unpriced, invalid)
 * - drift validation that reports without mutating
 * - guest possession functions (anonymous-boundary bootstrap contract)
 * - RLS cart possession (own vs cross-customer) under the restricted role
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { CartsService } from '../carts.service';
import { generateULID } from '@spareparts/contracts';
import { AuthContextManager } from '../../../prisma/auth-context.extension';

const ADMIN_DATABASE_URL =
  process.env.SEED_DATABASE_URL ||
  (process.env.DATABASE_URL
    ? process.env.DATABASE_URL.replace(
        /\/[^/?]+(\?.*)?$/,
        `/${new URL(process.env.TEST_DATABASE_URL ?? 'postgresql://x:x@localhost/test_spareparts').pathname.slice(1)}`,
      )
    : 'postgresql://spareparts:spareparts@localhost:5433/test_spareparts');

const RESTRICTED_DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://test_spareparts:test_spareparts@localhost:5433/test_spareparts';

describe('Server Cart Integration', () => {
  let admin: PrismaClient;
  let restricted: PrismaClient;
  let carts: CartsService;

  let tenantA: { id: string; name: string };
  let tenantB: { id: string; name: string };
  let variantPriced: string;
  let variantOtherTenant: string;
  let variantUnpriced: string;
  let variantDraft: string;

  const customerId = `guest:test-${generateULID()}`;

  beforeAll(async () => {
    admin = createPrismaClient(ADMIN_DATABASE_URL);
    restricted = createPrismaClient(RESTRICTED_DATABASE_URL);
    await admin.$connect();
    await restricted.$connect();

    // The write path executes inside withRlsTransaction, which fails
    // closed without an ambient auth context. Specs drive the service the
    // way the request pipeline does: every call scoped by withContext.
    const inner = new CartsService({ db: admin } as never);
    const customerContext = (customerId: string) => ({
      accountId: customerId,
      identityId: customerId,
      scope: 'customer',
    });
    carts = {
      syncLines: (customerId: string, lines: { variantId: string; quantity: number }[]) =>
        AuthContextManager.withContext(customerContext(customerId), () =>
          inner.syncLines(customerId, lines),
        ),
      getCarts: (customerId: string) =>
        AuthContextManager.withContext(customerContext(customerId), () =>
          inner.getCarts(customerId),
        ),
      validateCart: (customerId: string) =>
        AuthContextManager.withContext(customerContext(customerId), () =>
          inner.validateCart(customerId),
        ),
    } as unknown as CartsService;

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
          code: 'converted',
          label: 'Converted',
          isModifiable: false,
          isConvertible: false,
          isDeleted: false,
        },
      ],
      skipDuplicates: true,
    });
    await admin.productStatus.createMany({
      data: [
        { code: 'published', label: 'Published' },
        { code: 'draft', label: 'Draft' },
      ],
      skipDuplicates: true,
    });

    tenantA = await admin.tenant.create({
      data: {
        id: `t_${generateULID()}`,
        name: 'Cart Spec Tenant A',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    tenantB = await admin.tenant.create({
      data: {
        id: `t_${generateULID()}`,
        name: 'Cart Spec Tenant B',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    const mkProduct = async (tenantId: string, status: string, name: string) =>
      admin.product.create({
        data: {
          id: `p_${generateULID()}`,
          tenantId,
          status,
          slug: `slug-${generateULID()}`,
          name,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });

    const mkVariant = async (productId: string, tenantId: string, attributes: object | null) =>
      admin.variant.create({
        data: {
          id: `v_${generateULID()}`,
          productId,
          tenantId,
          sku: `sku-${generateULID()}`,
          name: 'Standard',
          attributes: attributes ?? undefined,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });

    const pA = await mkProduct(tenantA.id, 'published', 'Spec Product A');
    const pB = await mkProduct(tenantB.id, 'published', 'Spec Product B');
    const pNoPrice = await mkProduct(tenantA.id, 'published', 'Spec Unpriced');
    const pDraft = await mkProduct(tenantA.id, 'draft', 'Spec Draft');

    variantPriced = (await mkVariant(pA.id, tenantA.id, { price: '500', stock: '10' })).id;
    variantOtherTenant = (await mkVariant(pB.id, tenantB.id, { price: '750', stock: '5' })).id;
    variantUnpriced = (await mkVariant(pNoPrice.id, tenantA.id, { stock: '3' })).id;
    variantDraft = (await mkVariant(pDraft.id, tenantA.id, { price: '100' })).id;

    for (const [variantId, tenantId, stock] of [
      [variantPriced, tenantA.id, 10],
      [variantOtherTenant, tenantB.id, 5],
    ] as const) {
      await admin.inventoryItem.create({
        data: {
          id: `inv_${generateULID()}`,
          tenantId,
          catalogVariantId: variantId,
          onHandQuantity: stock,
          reservedQuantity: 0,
          allocatedQuantity: 0,
          isActive: true,
          isSellable: true,
        },
      });
    }
  });

  afterAll(async () => {
    await admin.$disconnect();
    await restricted.$disconnect();
  });

  describe('syncLines', () => {
    it('creates carts grouped per tenant with server-derived prices', async () => {
      const result = await carts.syncLines(customerId, [
        { variantId: variantPriced, quantity: 2 },
        { variantId: variantOtherTenant, quantity: 1 },
      ]);

      expect(result.cart.carts).toHaveLength(2);
      const byTenant = new Map(result.cart.carts.map((c) => [c.tenantId, c]));
      expect(byTenant.get(tenantA.id)?.items[0]?.unitPrice).toBe('500.00');
      expect(byTenant.get(tenantB.id)?.items[0]?.unitPrice).toBe('750.00');
      expect(result.cart.itemCount).toBe(3);
      expect(result.cart.grandTotal).toBe('1750.00');
      expect(result.outcomes.every((o) => o.outcome === 'synced')).toBe(true);
    });

    it('serializes concurrent first-time syncs without failures or duplicate lines', async () => {
      // Regression: concurrent first-time syncs raced the cart insert and
      // surfaced unique violations as 500s, or interleaved delete/create
      // into duplicated lines. Exactly one active cart with one line must
      // survive any interleaving.
      const racingCustomer = `guest:test-${generateULID()}`;
      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          carts.syncLines(racingCustomer, [{ variantId: variantPriced, quantity: 1 }]),
        ),
      );
      expect(results.every((r) => r.outcomes[0]?.outcome === 'synced')).toBe(true);

      const rows = await admin.cart.findMany({
        where: { customerId: racingCustomer, tenantId: tenantA.id, status: 'active' },
        include: { items: true },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.items).toHaveLength(1);
      expect(rows[0]?.items[0]?.quantity).toBe(1);
    });

    it('cart creation survives empty-string audit-metadata residue on pooled connections', async () => {
      // Regression (production-only defect): PostgreSQL cannot truly
      // unset a custom GUC — once any transaction on a pooled connection
      // sets app.audit_metadata transaction-locally (every inventory
      // mutation does), the post-commit session value becomes the empty
      // string. The checkout status-history trigger then evaluated
      // ''::jsonb on every later cart insert on that connection, so any
      // inventory mutation permanently poisoned customer cart creation
      // and checkout with 500s. The trigger now treats the empty state
      // as absent; this pins the exact poisoned-session state on one
      // connection.
      const poisonedCustomer = `guest:test-${generateULID()}`;
      await admin.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.audit_metadata', '', true)`;
        await tx.cart.create({
          data: {
            id: `cart_${generateULID()}`,
            customerId: poisonedCustomer,
            tenantId: tenantA.id,
            status: 'active',
          },
        });
      });

      const rows = await admin.cart.findMany({
        where: { customerId: poisonedCustomer, tenantId: tenantA.id },
      });
      expect(rows).toHaveLength(1);
    });

    it('allows a fresh cart after the previous one converted at checkout', async () => {
      // Regression: conversion leaves the row in place, and the blanket
      // unique constraint occupied the customer/tenant slot forever —
      // repeat purchases failed with an unhandled unique violation.
      const returningCustomer = `guest:test-${generateULID()}`;
      await carts.syncLines(returningCustomer, [{ variantId: variantPriced, quantity: 1 }]);
      await admin.cart.updateMany({
        where: { customerId: returningCustomer, tenantId: tenantA.id, status: 'active' },
        data: { status: 'converted' },
      });

      const result = await carts.syncLines(returningCustomer, [
        { variantId: variantPriced, quantity: 3 },
      ]);
      expect(result.outcomes[0]?.outcome).toBe('synced');
      expect(result.cart.itemCount).toBe(3);

      const activeRows = await admin.cart.findMany({
        where: { customerId: returningCustomer, tenantId: tenantA.id, status: 'active' },
      });
      expect(activeRows).toHaveLength(1);
      const convertedRows = await admin.cart.findMany({
        where: { customerId: returningCustomer, tenantId: tenantA.id, status: 'converted' },
      });
      expect(convertedRows).toHaveLength(1);
    });

    it('reports per-line rejection for unpublished, unpriced, and invalid lines', async () => {
      const result = await carts.syncLines(customerId, [
        { variantId: variantDraft, quantity: 1 },
        { variantId: variantUnpriced, quantity: 1 },
        { variantId: 'v_nonexistent', quantity: 1 },
        { variantId: variantPriced, quantity: 0 },
        { variantId: variantPriced, quantity: 1000 },
      ]);

      const byId = new Map(result.outcomes.map((o) => [o.variantId, o]));
      expect(byId.get(variantDraft)?.outcome).toBe('unavailable');
      expect(byId.get(variantUnpriced)?.outcome).toBe('unavailable');
      expect(byId.get('v_nonexistent')?.outcome).toBe('unavailable');
      const invalid = result.outcomes.filter((o) => o.outcome === 'invalid');
      expect(invalid).toHaveLength(2);
    });
  });

  describe('validateCart', () => {
    it('reports price drift and stock changes without mutating the cart', async () => {
      await carts.syncLines(customerId, [{ variantId: variantPriced, quantity: 2 }]);

      // Change price and reduce stock after the snapshot
      await admin.variant.update({
        where: { id: variantPriced },
        data: { attributes: { price: '600', stock: '1' } },
      });
      await admin.inventoryItem.updateMany({
        where: { catalogVariantId: variantPriced },
        data: { onHandQuantity: 1 },
      });

      const report = await carts.validateCart(customerId);
      const line = report.lines.find((l) => l.variantId === variantPriced);
      expect(line?.status).not.toBe('ok');
      expect(line?.issues.join(' ')).toContain('price changed from 500.00 to 600.00');
      expect(line?.issues.join(' ')).toContain('only 1 in stock');
      expect(line?.currentStock).toBe(1);
      expect(report.checkoutReady).toBe(false);

      // Cart snapshot is untouched
      const view = await carts.getCarts(customerId);
      const item = view.carts.flatMap((c) => c.items).find((i) => i.variantId === variantPriced);
      expect(item?.unitPrice).toBe('500.00');
    });

    it('reports unavailable when the product is unpublished', async () => {
      await carts.syncLines(customerId, [{ variantId: variantPriced, quantity: 1 }]);
      await admin.product.update({
        where: {
          id: (await admin.variant.findUnique({ where: { id: variantPriced } }))!.productId,
        },
        data: { status: 'draft' },
      });

      const report = await carts.validateCart(customerId);
      const line = report.lines.find((l) => l.variantId === variantPriced);
      expect(line?.status).toBe('unavailable');
      expect(report.checkoutReady).toBe(false);
    });
  });

  describe('guest possession functions', () => {
    /** Run `fn` inside a transaction with the anonymous actor context. */
    const asAnonymous = <T>(fn: (tx: PrismaClient) => Promise<T>) =>
      restricted.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.actor_kind', 'anonymous', true)`;
        return fn(tx as PrismaClient);
      });

    it('mints and resolves a guest session under the anonymous boundary', async () => {
      const [{ token, customerId: guestId }] = await asAnonymous(
        (tx) =>
          tx.$queryRaw<
            [{ token: string; customerId: string }]
          >`SELECT * FROM app.create_guest_session()`,
      );
      expect(token).toMatch(/^gst_/);
      expect(guestId).toMatch(/^guest:/);

      const resolved = await asAnonymous(
        (tx) =>
          tx.$queryRaw<[{ customerId: string }]>`SELECT * FROM app.resolve_guest_session(${token})`,
      );
      expect(resolved[0]?.customerId).toBe(guestId);
    });

    it('rejects unknown tokens and non-anonymous callers', async () => {
      const resolved = await asAnonymous(
        (tx) =>
          tx.$queryRaw<
            [{ customerId: string }]
          >`SELECT * FROM app.resolve_guest_session('gst_deadbeef')`,
      );
      expect(resolved).toHaveLength(0);

      await expect(
        restricted.$queryRaw`SELECT * FROM app.create_guest_session()`,
      ).rejects.toThrow();
    });

    it('does not resolve expired sessions', async () => {
      const [{ token }] = await asAnonymous(
        (tx) =>
          tx.$queryRaw<
            [{ token: string; customerId: string }]
          >`SELECT * FROM app.create_guest_session()`,
      );
      await admin.$executeRaw`
        UPDATE guest_sessions SET expires_at = now() - interval '1 day'
        WHERE token_hash = encode(digest(${token}, 'sha256'), 'hex')`;
      const resolved = await asAnonymous(
        (tx) =>
          tx.$queryRaw<[{ customerId: string }]>`SELECT * FROM app.resolve_guest_session(${token})`,
      );
      expect(resolved).toHaveLength(0);
    });
  });

  describe('RLS cart possession (restricted role)', () => {
    const asCustomer = <T>(custId: string, fn: (tx: PrismaClient) => Promise<T>) =>
      restricted.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.actor_kind', 'customer', true)`;
        await tx.$executeRaw`SELECT set_config('app.current_customer_id', ${custId}, true)`;
        return fn(tx as PrismaClient);
      });

    it('allows own cart insert, denies cross-customer insert', async () => {
      const own = `cart_rls_${generateULID()}`;
      await asCustomer('guest:rls-owner', async (tx) => {
        await tx.$executeRaw`
          INSERT INTO carts (id, customer_id, tenant_id, status, updated_at)
          VALUES (${own}, 'guest:rls-owner', 't1', 'active', now())`;
      });

      const other = `cart_rls_${generateULID()}`;
      await expect(
        asCustomer(
          'guest:rls-owner',
          (tx) =>
            tx.$executeRaw`
            INSERT INTO carts (id, customer_id, tenant_id, status, updated_at)
            VALUES (${other}, 'guest:someone-else', 't1', 'active', now())`,
        ),
      ).rejects.toThrow(/row-level security/i);

      // Visibility: the owner sees only their own cart
      const visible = await asCustomer(
        'guest:rls-owner',
        (tx) => tx.$queryRaw<{ id: string }[]>`SELECT id FROM carts`,
      );
      expect(visible.map((c) => c.id)).toContain(own);
      expect(visible.every((c) => c.id !== other)).toBe(true);

      await admin.cart.delete({ where: { id: own } });
    });
  });
});
