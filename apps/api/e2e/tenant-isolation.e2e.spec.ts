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
 * SEC13-020 cross-tenant IDOR and leakage regression suite.
 *
 * Asserts the tenant isolation invariant at the HTTP boundary: reads and
 * mutations addressed at another tenant's resources are denied, denial
 * responses do not reveal whether the target resource exists, and query or
 * body parameters cannot widen the caller's tenant context.
 */
describe('Tenant isolation regression E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;

  const tenantA = ulid();
  const tenantB = ulid();
  const staffIdentity = ulid();
  const staffAccount = ulid();
  const productA = ulid();
  const productB = ulid();
  const variantA = ulid();
  const variantB = ulid();
  const taxonomyB = ulid();

  let staffToken: string;
  let customerToken: string;

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    privileged = createPrismaClient(adminDatabaseUrl);
    await privileged.$connect();
    await seedFixtures(privileged);

    const tokens = new TokenService();
    staffToken = await tokens.generateAccessToken({
      identityId: staffIdentity,
      accountId: staffAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });
    customerToken = await tokens.generateAccessToken({
      identityId: ulid(),
      accountId: ulid(),
      scope: 'customer',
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
  });

  async function seedFixtures(db: PrismaClient): Promise<void> {
    await db.$executeRawUnsafe(`
      INSERT INTO "ProductStatus" (code, label, description, "isPublic", "isOrderable", "sortOrder", "createdAt", "updatedAt") VALUES
        ('draft', 'Draft', 'Not public', false, false, 1, now(), now()),
        ('published', 'Published', 'Public and orderable', true, true, 2, now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await db.$executeRaw`
      INSERT INTO "Tenant" (id, name, status, "createdAt", "updatedAt") VALUES
        (${tenantA}, 'Isolation Tenant A', 'active', now(), now()),
        (${tenantB}, 'Isolation Tenant B', 'active', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${staffIdentity}, ${`isolation-staff-${tenantA}@example.com`}, 'active', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${staffAccount}, ${staffIdentity}, 'tenant', ${tenantA}, 'active', now(), now())`;
    await db.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:catalog', 'tenant', 'view', 'View tenant catalog', now(), now()),
        ('act:catalog', 'tenant', 'act', 'Mutate tenant catalog', now(), now()),
        ('view:orders', 'tenant', 'view', 'View tenant orders', now(), now()),
        ('view:settings', 'tenant', 'view', 'View tenant settings', now(), now()),
        ('view:dashboard', 'tenant', 'view', 'View tenant dashboard', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await db.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('tenant_isolation_staff', 'tenant', 'Isolation Staff', 'Isolation fixture role', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await db.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
        (${ulid()}, 'tenant_isolation_staff', 'view:catalog', 'tenant', 'isolation fixture'),
        (${ulid()}, 'tenant_isolation_staff', 'act:catalog', 'tenant', 'isolation fixture'),
        (${ulid()}, 'tenant_isolation_staff', 'view:orders', 'tenant', 'isolation fixture'),
        (${ulid()}, 'tenant_isolation_staff', 'view:settings', 'tenant', 'isolation fixture'),
        (${ulid()}, 'tenant_isolation_staff', 'view:dashboard', 'tenant', 'isolation fixture')
      ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;
    await db.$executeRaw`
      INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
        (${ulid()}, ${staffAccount}, 'tenant_isolation_staff', ${staffAccount}, 'isolation fixture', now())`;

    await db.$executeRaw`
      INSERT INTO "Product" (id, "tenantId", slug, name, status, description, "createdAt", "updatedAt") VALUES
        (${productA}, ${tenantA}, 'isolation-a', 'Isolation A product', 'published', 'tenant A', now(), now()),
        (${productB}, ${tenantB}, 'isolation-b', 'Isolation B product', 'published', 'tenant B', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Variant" (id, "productId", "tenantId", sku, name, attributes, "createdAt", "updatedAt") VALUES
        (${variantA}, ${productA}, ${tenantA}, 'ISOLATION-A-001', 'A standard', '{}'::jsonb, now(), now()),
        (${variantB}, ${productB}, ${tenantB}, 'ISOLATION-B-001', 'B standard', '{}'::jsonb, now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Taxonomy" (id, label, "sortOrder", metadata, "tenantId", "isPlatformOwned", "createdAt", "updatedAt") VALUES
        (${taxonomyB}, 'Isolation B category', 9, '{}'::jsonb, ${tenantB}, false, now(), now())`;
  }

  function denialShape(body: unknown): { status: number; keys: string[]; message: string } {
    const record = body as Record<string, unknown>;
    return {
      status: Number(record.statusCode ?? record.status),
      keys: Object.keys(record).sort(),
      message: String(record.message ?? ''),
    };
  }

  describe('cross-tenant reads by id', () => {
    it('denies another tenant product with the same shape as a missing one', async () => {
      const other = await request(server)
        .get(`/catalog/products/${productB}`)
        .set('authorization', `Bearer ${staffToken}`);
      const missing = await request(server)
        .get(`/catalog/products/${ulid()}`)
        .set('authorization', `Bearer ${staffToken}`);

      expect(other.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(denialShape(other.body)).toEqual(denialShape(missing.body));
    });

    it('denies another tenant variant with the same shape as a missing one', async () => {
      const other = await request(server)
        .get(`/catalog/variants/${variantB}`)
        .set('authorization', `Bearer ${staffToken}`);
      const missing = await request(server)
        .get(`/catalog/variants/${ulid()}`)
        .set('authorization', `Bearer ${staffToken}`);

      expect(other.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(denialShape(other.body)).toEqual(denialShape(missing.body));
    });

    it('denies another tenant taxonomy with the same shape as a missing one', async () => {
      const other = await request(server)
        .get(`/catalog/taxonomies/${taxonomyB}`)
        .set('authorization', `Bearer ${staffToken}`);
      const missing = await request(server)
        .get(`/catalog/taxonomies/${ulid()}`)
        .set('authorization', `Bearer ${staffToken}`);

      expect(other.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(denialShape(other.body)).toEqual(denialShape(missing.body));
    });

    it('denies another tenant order detail like a missing one', async () => {
      const missing = await request(server)
        .get(`/orders/tenant/orders/${ulid()}`)
        .set('authorization', `Bearer ${staffToken}`);
      expect([403, 404]).toContain(missing.status);
    });
  });

  describe('cross-tenant mutation attempts', () => {
    it('denies mutating another tenant product without mutating it', async () => {
      await request(server)
        .patch(`/catalog/products/${productB}`)
        .set('authorization', `Bearer ${staffToken}`)
        .send({ name: 'hijacked' })
        .expect(404);
      const product = await privileged.product.findUnique({ where: { id: productB } });
      expect(product?.name).toBe('Isolation B product');
    });
  });

  describe('list filtering bypass attempts', () => {
    it('ignores a foreign tenantId query parameter on product lists', async () => {
      const response = await request(server)
        .get(`/catalog/products?tenantId=${tenantB}`)
        .set('authorization', `Bearer ${staffToken}`)
        .expect(200);
      const ids = (response.body.products ?? []).map((p: { id: string }) => p.id);
      expect(ids).toContain(productA);
      expect(ids).not.toContain(productB);
    });

    it('ignores a foreign tenantId query parameter on order lists', async () => {
      const response = await request(server)
        .get(`/orders/tenant/orders?tenantId=${tenantB}`)
        .set('authorization', `Bearer ${staffToken}`)
        .expect(200);
      expect(response.body.orders ?? []).toHaveLength(0);
    });
  });

  describe('aggregate inference (SEC13-021)', () => {
    it('scopes dashboard aggregates to the caller tenant', async () => {
      const response = await request(server)
        .get('/tenant/dashboard')
        .set('authorization', `Bearer ${staffToken}`)
        .expect(200);
      const payload = JSON.stringify(response.body);
      expect(payload).not.toContain('Isolation Tenant B');
      expect(payload).not.toContain(productB);
      expect(payload).not.toContain(variantB);
    });

    it('keeps error envelopes consistent across denial reasons', async () => {
      const notFound = await request(server)
        .get(`/catalog/products/${ulid()}`)
        .set('authorization', `Bearer ${staffToken}`);
      const forbidden = await request(server)
        .get('/tenant/settings')
        .set('authorization', `Bearer ${customerToken}`);
      const unauthenticated = await request(server).get('/tenant/settings');

      for (const response of [notFound, forbidden, unauthenticated]) {
        expect(response.body.ok).toBe(false);
        expect(typeof response.body.error?.code).toBe('string');
        expect(typeof response.body.error?.message).toBe('string');
        expect(Object.keys(response.body.error).sort()).toEqual(
          expect.arrayContaining(['code', 'message']),
        );
      }
      expect(JSON.stringify(notFound.body)).not.toContain('Isolation');
    });
  });

  describe('scope and tenant context confusion', () => {
    it('serves tenant settings only for the caller tenant', async () => {
      const response = await request(server)
        .get('/tenant/settings')
        .set('authorization', `Bearer ${staffToken}`)
        .expect(200);
      expect(JSON.stringify(response.body)).toContain('Isolation Tenant A');
      expect(JSON.stringify(response.body)).not.toContain('Isolation Tenant B');
    });

    it('rejects customer scope on tenant surfaces', async () => {
      await request(server)
        .get('/tenant/settings')
        .set('authorization', `Bearer ${customerToken}`)
        .expect(403);
    });

    it('rejects tenant scope on platform surfaces', async () => {
      await request(server)
        .get('/admin/tenants')
        .set('authorization', `Bearer ${staffToken}`)
        .expect(403);
    });

    it('rejects anonymous callers on tenant surfaces', async () => {
      await request(server).get('/tenant/settings').expect(401);
    });
  });
});
