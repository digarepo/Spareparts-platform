import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import { TokenService } from '../src/infrastructure/token.service';

/**
 * Authorization boundary regression (TEST14-021 + TEST14-022).
 *
 * Prove the deny-by-default posture for missing or ambiguous authz inputs
 * and the platform/tenant/customer scope boundaries. Every denial must
 * happen without side effects — no partial execution may be observable.
 */
describe('AuthZ boundary regression E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;
  let restricted: PrismaClient;

  const tenantId = ulid();
  const orderId = ulid();
  const customerId = ulid();

  const managerIdentity = ulid();
  const managerAccount = ulid();
  const noPermsIdentity = ulid();
  const noPermsAccount = ulid();
  const platformIdentity = ulid();
  const platformAccount = ulid();

  let managerToken: string;
  let noPermsToken: string;
  let platformToken: string;
  let customerToken: string;
  let mismatchedToken: string;

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    privileged = createPrismaClient(adminDatabaseUrl);
    restricted = createPrismaClient(restrictedDatabaseUrl);
    await privileged.$connect();
    await seedFixtures();

    const tokens = new TokenService();
    managerToken = await tokens.generateAccessToken({
      identityId: managerIdentity,
      accountId: managerAccount,
      scope: 'tenant',
      tenantId,
    });
    noPermsToken = await tokens.generateAccessToken({
      identityId: noPermsIdentity,
      accountId: noPermsAccount,
      scope: 'tenant',
      tenantId,
    });
    platformToken = await tokens.generateAccessToken({
      identityId: platformIdentity,
      accountId: platformAccount,
      scope: 'platform',
    });
    customerToken = await tokens.generateAccessToken({
      identityId: ulid(),
      accountId: ulid(),
      scope: 'customer',
    });
    // Scope/category mismatch: claims say tenant, but the backing account
    // is platform-scoped. The guard must evaluate the real account, never
    // the caller-supplied claims alone.
    mismatchedToken = await tokens.generateAccessToken({
      identityId: platformIdentity,
      accountId: platformAccount,
      scope: 'tenant',
      tenantId,
    });

    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    server = app.getHttpServer();
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await privileged?.$disconnect();
    await restricted?.$disconnect();
  });

  async function seedFixtures(): Promise<void> {
    await privileged.$executeRawUnsafe(`
      INSERT INTO "OrderStatus" (code, label, description, "isModifiable", "isTerminal", "allowsAddressUpdates", "sortOrder", "createdAt", "updatedAt") VALUES
        ('pending', 'Pending', 'Awaiting confirmation', true, false, true, 1, now(), now()),
        ('confirmed', 'Confirmed', 'Accepted by tenant', true, false, false, 2, now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await privileged.$executeRaw`
      INSERT INTO "Tenant" (id, name, status, "createdAt", "updatedAt") VALUES
        (${tenantId}, 'AuthZ Boundary Tenant', 'active', now(), now())`;
    await privileged.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${managerIdentity}, ${`authz-manager-${tenantId}@example.com`}, 'active', now(), now()),
        (${noPermsIdentity}, ${`authz-noperms-${tenantId}@example.com`}, 'active', now(), now()),
        (${platformIdentity}, 'authz-platform@example.com', 'active', now(), now())`;
    await privileged.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${managerAccount}, ${managerIdentity}, 'tenant', ${tenantId}, 'active', now(), now()),
        (${noPermsAccount}, ${noPermsIdentity}, 'tenant', ${tenantId}, 'active', now(), now()),
        (${platformAccount}, ${platformIdentity}, 'platform', null, 'active', now(), now())`;
    await privileged.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:orders', 'tenant', 'view', 'View tenant orders', now(), now()),
        ('act:orders', 'tenant', 'act', 'Act on tenant orders', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await privileged.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('authz_order_manager', 'tenant', 'Order Manager', 'authz fixture role', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await privileged.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
        (${ulid()}, 'authz_order_manager', 'view:orders', 'tenant', 'authz fixture'),
        (${ulid()}, 'authz_order_manager', 'act:orders', 'tenant', 'authz fixture')
      ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;
    await privileged.$executeRaw`
      INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
        (${ulid()}, ${managerAccount}, 'authz_order_manager', ${managerAccount}, 'authz fixture', now())`;

    const address = JSON.stringify({
      street: '1 Boundary Road',
      city: 'Addis Ababa',
      state: 'Addis Ababa',
      country: 'ET',
    });
    await privileged.$executeRaw`
      INSERT INTO orders (id, customer_id, tenant_id, status, currency, subtotal_amount, tax_amount, shipping_amount, total_amount, shipping_address, billing_address, total_items, created_at, updated_at) VALUES
        (${orderId}, ${customerId}, ${tenantId}, 'pending', 'ETB', '100.00', '15.00', '10.00', '125.00', ${address}::jsonb, ${address}::jsonb, 1, now(), now())`;
  }

  async function orderStatus(): Promise<string> {
    const rows = await privileged.$queryRaw<{ status: string }[]>`
      SELECT status FROM orders WHERE id = ${orderId}`;
    return rows[0]?.status ?? 'missing';
  }

  const mutation = (token?: string) => {
    const agent = request(server).patch(`/orders/tenant/orders/${orderId}/status`);
    if (token) agent.set('authorization', `Bearer ${token}`);
    return agent.send({ status: 'confirmed' });
  };

  describe('deny-by-default for missing or ambiguous inputs (TEST14-021)', () => {
    it('denies requests without a token on protected surfaces', async () => {
      await request(server).get('/orders/tenant/orders').expect(401);
      await mutation().expect(401);
      expect(await orderStatus()).toBe('pending');
    });

    it('denies malformed tokens', async () => {
      await request(server)
        .get('/orders/tenant/orders')
        .set('authorization', 'Bearer not-a-jwt')
        .expect(401);
    });

    it('denies authenticated tenant staff lacking the permission, without side effects', async () => {
      await request(server)
        .get('/orders/tenant/orders')
        .set('authorization', `Bearer ${noPermsToken}`)
        .expect(403);
      await mutation(noPermsToken).expect(403);
      expect(await orderStatus()).toBe('pending');
    });

    it('denies scope/category-mismatched tokens claiming tenant access for a platform account', async () => {
      await request(server)
        .get('/orders/tenant/orders')
        .set('authorization', `Bearer ${mismatchedToken}`)
        .expect(403);
      await mutation(mismatchedToken).expect(403);
      expect(await orderStatus()).toBe('pending');
    });

    it('permits the correctly scoped and permitted actor', async () => {
      await request(server)
        .get('/orders/tenant/orders')
        .set('authorization', `Bearer ${managerToken}`)
        .expect(200);
    });
  });

  describe('platform / tenant / customer scope boundaries (TEST14-022)', () => {
    it('denies customer scope on tenant operational surfaces', async () => {
      await request(server)
        .get('/orders/tenant/orders')
        .set('authorization', `Bearer ${customerToken}`)
        .expect(403);
      await mutation(customerToken).expect(403);
      expect(await orderStatus()).toBe('pending');
    });

    it('denies tenant staff on platform governance surfaces', async () => {
      await request(server)
        .get('/admin/policies')
        .set('authorization', `Bearer ${managerToken}`)
        .expect(403);
      await request(server)
        .get('/admin/staff')
        .set('authorization', `Bearer ${managerToken}`)
        .expect(403);
    });

    it('denies platform staff on tenant operational surfaces', async () => {
      await request(server)
        .get('/orders/tenant/orders')
        .set('authorization', `Bearer ${platformToken}`)
        .expect(403);
      await mutation(platformToken).expect(403);
      expect(await orderStatus()).toBe('pending');
    });

    it('denies customer scope on platform governance surfaces', async () => {
      await request(server)
        .get('/admin/policies')
        .set('authorization', `Bearer ${customerToken}`)
        .expect(403);
    });

    it('does not leak tenant resource existence across the customer boundary', async () => {
      const detail = await request(server)
        .get(`/orders/tenant/orders/${orderId}`)
        .set('authorization', `Bearer ${customerToken}`)
        .expect(403);
      const missing = await request(server)
        .get(`/orders/tenant/orders/${ulid()}`)
        .set('authorization', `Bearer ${customerToken}`)
        .expect(403);
      // Existence non-leakage: status, code, and message must be
      // indistinguishable. correlationId is a random per-request reference
      // and carries no resource information, so it is excluded by design.
      const strip = (body: { error?: Record<string, unknown> }) => {
        const error = { ...(body.error ?? {}) };
        delete error.correlationId;
        return { ...body, error };
      };
      expect(strip(detail.body)).toEqual(strip(missing.body));
      expect(detail.body.error.correlationId).toBeTruthy();
    });
  });
});
