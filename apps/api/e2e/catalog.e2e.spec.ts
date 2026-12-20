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
 * Catalog HTTP boundary e2e.
 *
 * Public storefront reads stay anonymous and published-only. Tenant actors
 * read inside their own tenant boundary, tenant catalog reads require
 * view:catalog when the caller is a tenant staff account, and every mutation
 * requires act:catalog in tenant scope. Fixtures are seeded through the
 * privileged migration role while the application uses the restricted role.
 */
describe('Catalog API boundary E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;

  const tenantA = ulid();
  const tenantB = ulid();
  const productAPublished = ulid();
  const productADraft = ulid();
  const productBPublished = ulid();
  const variantA = ulid();
  const variantB = ulid();
  const platformTaxonomy = ulid();
  const tenantATaxonomy = ulid();
  const tenantBTaxonomy = ulid();

  const managerIdentity = ulid();
  const operationsIdentity = ulid();
  const financeIdentity = ulid();
  const managerAccount = ulid();
  const operationsAccount = ulid();
  const financeAccount = ulid();

  let managerToken: string;
  let operationsToken: string;
  let financeToken: string;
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
    managerToken = await tokens.generateAccessToken({
      identityId: managerIdentity,
      accountId: managerAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });
    operationsToken = await tokens.generateAccessToken({
      identityId: operationsIdentity,
      accountId: operationsAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });
    financeToken = await tokens.generateAccessToken({
      identityId: financeIdentity,
      accountId: financeAccount,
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
  });

  afterAll(async () => {
    await app?.close();
    await privileged?.$disconnect();
  });

  async function seedFixtures(db: PrismaClient): Promise<void> {
    await db.$executeRawUnsafe(`
      INSERT INTO "ProductStatus" (code, label, description, "isPublic", "isOrderable", "sortOrder", "createdAt", "updatedAt") VALUES
        ('draft', 'Draft', 'Not public', false, false, 1, now(), now()),
        ('published', 'Published', 'Public and orderable', true, true, 2, now(), now()),
        ('inactive', 'Inactive', 'Withdrawn', false, false, 3, now(), now())
      ON CONFLICT (code) DO NOTHING
    `);

    await db.$executeRaw`
      INSERT INTO "Tenant" (id, name, status, "createdAt", "updatedAt") VALUES
        (${tenantA}, 'Catalog Boundary Tenant A', 'active', now(), now()),
        (${tenantB}, 'Catalog Boundary Tenant B', 'active', now(), now())`;

    await db.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${managerIdentity}, ${`catalog-manager-${tenantA}@example.com`}, 'active', now(), now()),
        (${operationsIdentity}, ${`catalog-operations-${tenantA}@example.com`}, 'active', now(), now()),
        (${financeIdentity}, ${`catalog-finance-${tenantA}@example.com`}, 'active', now(), now())`;

    await db.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${managerAccount}, ${managerIdentity}, 'tenant', ${tenantA}, 'active', now(), now()),
        (${operationsAccount}, ${operationsIdentity}, 'tenant', ${tenantA}, 'active', now(), now()),
        (${financeAccount}, ${financeIdentity}, 'tenant', ${tenantA}, 'active', now(), now())`;

    await db.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:catalog', 'tenant', 'view', 'View tenant product catalog', now(), now()),
        ('act:catalog', 'tenant', 'act', 'Create and edit tenant product listings', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await db.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('tenant_catalog_manager', 'tenant', 'Catalog Manager', 'Catalog fixture role', now(), now()),
        ('tenant_operations', 'tenant', 'Operations Manager', 'Operations fixture role', now(), now()),
        ('tenant_finance', 'tenant', 'Finance Viewer', 'Finance fixture role', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await db.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
        (${ulid()}, 'tenant_catalog_manager', 'view:catalog', 'tenant', 'catalog boundary fixture'),
        (${ulid()}, 'tenant_catalog_manager', 'act:catalog', 'tenant', 'catalog boundary fixture'),
        (${ulid()}, 'tenant_operations', 'view:catalog', 'tenant', 'catalog boundary fixture')
      ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;
    await db.$executeRaw`
      INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
        (${ulid()}, ${managerAccount}, 'tenant_catalog_manager', ${managerAccount}, 'catalog boundary fixture', now()),
        (${ulid()}, ${operationsAccount}, 'tenant_operations', ${managerAccount}, 'catalog boundary fixture', now()),
        (${ulid()}, ${financeAccount}, 'tenant_finance', ${managerAccount}, 'catalog boundary fixture', now())`;

    await db.$executeRaw`
      INSERT INTO "Product" (id, "tenantId", slug, name, status, description, "createdAt", "updatedAt") VALUES
        (${productAPublished}, ${tenantA}, 'boundary-a-published', 'Boundary A Published', 'published', 'tenant A published', now(), now()),
        (${productADraft}, ${tenantA}, 'boundary-a-draft', 'Boundary A Draft', 'draft', 'tenant A draft', now(), now()),
        (${productBPublished}, ${tenantB}, 'boundary-b-published', 'Boundary B Published', 'published', 'tenant B published', now(), now())`;

    await db.$executeRaw`
      INSERT INTO "Variant" (id, "productId", "tenantId", sku, name, attributes, "createdAt", "updatedAt") VALUES
        (${variantA}, ${productAPublished}, ${tenantA}, 'BOUNDARY-A-001', 'Boundary A standard', ${JSON.stringify({ price: '1250', stock: '4' })}::jsonb, now(), now()),
        (${variantB}, ${productBPublished}, ${tenantB}, 'BOUNDARY-B-001', 'Boundary B standard', ${JSON.stringify({ price: '1500', stock: '2' })}::jsonb, now(), now())`;

    await db.$executeRaw`
      INSERT INTO "Taxonomy" (id, label, "sortOrder", metadata, "tenantId", "isPlatformOwned", "createdAt", "updatedAt") VALUES
        (${platformTaxonomy}, 'Boundary platform category', 1, '{}'::jsonb, null, true, now(), now()),
        (${tenantATaxonomy}, 'Boundary tenant A category', 2, '{}'::jsonb, ${tenantA}, false, now(), now()),
        (${tenantBTaxonomy}, 'Boundary tenant B category', 3, '{}'::jsonb, ${tenantB}, false, now(), now())`;
  }

  describe('public catalog reads', () => {
    it('lists published products across tenants for anonymous storefront traffic', async () => {
      const response = await request(server).get('/catalog/products').expect(200);
      const ids = response.body.products.map((product: { id: string }) => product.id);
      expect(ids).toEqual(expect.arrayContaining([productAPublished, productBPublished]));
      expect(ids).not.toContain(productADraft);
      for (const product of response.body.products) {
        expect(product.status).toBe('published');
      }
    });

    it('forces status=published even when a draft filter is requested anonymously', async () => {
      const response = await request(server).get('/catalog/products?status=draft').expect(200);
      expect(response.body.products.map((product: { id: string }) => product.id)).not.toContain(
        productADraft,
      );
      for (const product of response.body.products) {
        expect(product.status).toBe('published');
      }
    });

    it('allows an authenticated customer to use the public catalog read posture', async () => {
      const response = await request(server)
        .get('/catalog/products')
        .set('authorization', `Bearer ${customerToken}`)
        .expect(200);
      expect(response.body.products.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('tenant reads', () => {
    it('keeps tenant product reads inside the caller tenant boundary', async () => {
      const draftResponse = await request(server)
        .get('/catalog/products?status=draft')
        .set('authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(draftResponse.body.products.map((product: { id: string }) => product.id)).toEqual([
        productADraft,
      ]);

      const publishedResponse = await request(server)
        .get('/catalog/products?status=published')
        .set('authorization', `Bearer ${managerToken}`)
        .expect(200);
      const publishedIds = publishedResponse.body.products.map(
        (product: { id: string }) => product.id,
      );
      expect(publishedIds).toContain(productAPublished);
      expect(publishedIds).not.toContain(productBPublished);
    });

    it('returns 404 for cross-tenant product and variant reads', async () => {
      await request(server)
        .get(`/catalog/products/${productBPublished}`)
        .set('authorization', `Bearer ${managerToken}`)
        .expect(404);
      await request(server)
        .get(`/catalog/variants/${variantB}`)
        .set('authorization', `Bearer ${managerToken}`)
        .expect(404);
      await request(server)
        .get(`/catalog/products/${productBPublished}/variants`)
        .set('authorization', `Bearer ${managerToken}`)
        .expect(404);
    });

    it('requires view:catalog for tenant staff reads without blocking anonymous public reads', async () => {
      await request(server).get('/catalog/products').expect(200);
      await request(server)
        .get('/catalog/products')
        .set('authorization', `Bearer ${financeToken}`)
        .expect(403);
      await request(server)
        .get('/catalog/products')
        .set('authorization', `Bearer ${operationsToken}`)
        .expect(200);
    });
  });

  describe('taxonomy ownership and classification boundaries', () => {
    it('shows platform and own tenant taxonomy while hiding another tenant taxonomy', async () => {
      const tenantResponse = await request(server)
        .get('/catalog/taxonomies')
        .set('authorization', `Bearer ${managerToken}`)
        .expect(200);
      const ids = tenantResponse.body.taxonomies.map((taxonomy: { id: string }) => taxonomy.id);
      expect(ids).toEqual(expect.arrayContaining([platformTaxonomy, tenantATaxonomy]));
      expect(ids).not.toContain(tenantBTaxonomy);

      const publicResponse = await request(server).get('/catalog/taxonomies').expect(200);
      const publicIds = publicResponse.body.taxonomies.map(
        (taxonomy: { id: string }) => taxonomy.id,
      );
      expect(publicIds).toContain(platformTaxonomy);
      expect(publicIds).not.toEqual(expect.arrayContaining([tenantATaxonomy, tenantBTaxonomy]));
    });

    it('creates tenant-owned taxonomy but rejects tenant mutation of platform-owned taxonomy', async () => {
      const created = await request(server)
        .post('/catalog/taxonomies')
        .set('authorization', `Bearer ${managerToken}`)
        .send({ label: `Tenant internal ${ulid()}`, metadata: {}, isPlatformOwned: false })
        .expect(201);
      expect(created.body.isPlatformOwned).toBe(false);
      const stored = await privileged.taxonomy.findUnique({ where: { id: created.body.id } });
      expect(stored?.tenantId).toBe(tenantA);
      expect(stored?.isPlatformOwned).toBe(false);

      await request(server)
        .patch(`/catalog/taxonomies/${platformTaxonomy}`)
        .set('authorization', `Bearer ${managerToken}`)
        .send({ label: 'tenant attempted platform rename' })
        .expect(403);
    });

    it('rejects classification assignment to another tenant taxonomy and writes assignment history for valid categories', async () => {
      await request(server)
        .post(`/catalog/products/${productADraft}/classifications`)
        .set('authorization', `Bearer ${managerToken}`)
        .send({
          productId: productADraft,
          taxonomyId: tenantBTaxonomy,
          reason: 'Cross tenant taxonomy assignment regression',
        })
        .expect(404);

      const assigned = await request(server)
        .post(`/catalog/products/${productADraft}/classifications`)
        .set('authorization', `Bearer ${managerToken}`)
        .send({
          productId: productADraft,
          taxonomyId: tenantATaxonomy,
          reason: 'Valid tenant taxonomy assignment regression',
        })
        .expect(201);
      expect(assigned.body.auditReference).toBeTruthy();

      const history = await privileged.productTaxonomyHistory.findUnique({
        where: { id: assigned.body.auditReference },
      });
      expect(history).toMatchObject({
        productId: productADraft,
        taxonomyId: tenantATaxonomy,
        tenantId: tenantA,
        action: 'assign',
        changedBy: managerAccount,
        reason: 'Valid tenant taxonomy assignment regression',
      });
    });
  });

  describe('mutation authorization', () => {
    const taxonomyId = ulid();
    const mutationRoutes: Array<[string, string]> = [
      ['post', '/catalog/products'],
      ['patch', `/catalog/products/${productADraft}`],
      ['post', `/catalog/products/${productADraft}/publish`],
      ['post', '/catalog/variants'],
      ['patch', `/catalog/variants/${variantA}`],
      ['post', '/catalog/taxonomies'],
      ['patch', `/catalog/taxonomies/${taxonomyId}`],
      ['post', `/catalog/products/${productADraft}/classifications`],
      ['delete', `/catalog/products/${productADraft}/classifications/${taxonomyId}`],
      ['post', '/catalog/classifications/bulk'],
      ['delete', `/catalog/taxonomies/${taxonomyId}/soft`],
      ['delete', `/catalog/taxonomies/${taxonomyId}/hard`],
      ['delete', `/catalog/variants/${variantA}/soft`],
      ['delete', `/catalog/variants/${variantA}/hard`],
    ];

    for (const [method, path] of mutationRoutes) {
      it(`rejects anonymous ${method.toUpperCase()} ${path} before service execution`, async () => {
        const agent = request(server);
        const response = await agent[method as 'post' | 'patch' | 'delete'](path).send({});
        expect(
          response.status,
          `${method.toUpperCase()} ${path} returned ${response.status}: ${JSON.stringify(response.body)}`,
        ).toBe(401);
      });

      it(`rejects view-only tenant staff for ${method.toUpperCase()} ${path}`, async () => {
        const agent = request(server)[method as 'post' | 'patch' | 'delete'](path);
        const response = await agent.set('authorization', `Bearer ${operationsToken}`).send({});
        expect(
          response.status,
          `${method.toUpperCase()} ${path} returned ${response.status}: ${JSON.stringify(response.body)}`,
        ).toBe(403);
      });
    }

    it('rejects non-tenant authenticated mutation attempts', async () => {
      await request(server)
        .post('/catalog/products')
        .set('authorization', `Bearer ${customerToken}`)
        .send({ name: 'x', slug: 'x' })
        .expect(403);
    });

    it('permits a catalog mutation for tenant staff holding act:catalog', async () => {
      const response = await request(server)
        .post('/catalog/products')
        .set('authorization', `Bearer ${managerToken}`)
        .send({
          name: `Boundary Created ${ulid()}`,
          slug: `boundary-created-${ulid().toLowerCase()}`,
          description: 'created by the catalog boundary test',
          status: 'draft',
        })
        .expect(201);
      expect(response.body.product.tenantId).toBe(tenantA);
      expect(response.body.product.status).toBe('draft');
      expect(response.body.auditReference).not.toBe(response.body.correlationReference);
      const audit = await privileged.catalogMutationAudit.findUnique({
        where: { id: response.body.auditReference },
      });
      expect(audit).toMatchObject({
        tenantId: tenantA,
        productId: response.body.product.id,
        action: 'product.create',
        actorAccountId: managerAccount,
        correlationId: response.body.correlationReference,
      });
    });

    it('does not mutate another tenant product even with act:catalog', async () => {
      const before = await privileged.product.findUnique({ where: { id: productBPublished } });
      await request(server)
        .patch(`/catalog/products/${productBPublished}`)
        .set('authorization', `Bearer ${managerToken}`)
        .send({ description: 'cross tenant mutation attempt' })
        .expect(404);
      const after = await privileged.product.findUnique({ where: { id: productBPublished } });
      expect(after?.description).toBe(before?.description);
    });

    it('derives a slug and creates the initial variant atomically', async () => {
      const marker = ulid().toLowerCase();
      const response = await request(server)
        .post('/catalog/products')
        .set('authorization', `Bearer ${managerToken}`)
        .send({
          name: `Boundary Derived Product ${marker}`,
          description: 'created without a client supplied slug',
          reason: 'Boundary regression product creation',
          initialVariant: {
            sku: `BOUNDARY-${marker.toUpperCase()}`,
            name: 'Standard configuration',
            price: 1250,
            quantity: 4,
          },
        })
        .expect(201);

      expect(response.body.product.slug).toBe(`boundary-derived-product-${marker}`);
      expect(response.body.product.variants).toHaveLength(1);
      // Legacy `quantity` payloads are inert: stock is never a catalog
      // attribute and no inventory is initialized without openingStock.
      expect(response.body.product.variants[0]).toMatchObject({
        sku: `BOUNDARY-${marker.toUpperCase()}`,
        price: 1250,
        availability: { tracked: false, sellable: false, quantity: null },
      });
      expect(response.body.product.variants[0].quantity).toBeUndefined();

      const history = await privileged.productStatusHistory.findFirst({
        where: { productId: response.body.product.id, tenantId: tenantA },
      });
      expect(history?.reason).toBe('Boundary regression product creation');
    });

    it('rejects a duplicate initial-variant SKU inside the tenant before creation', async () => {
      const response = await request(server)
        .post('/catalog/products')
        .set('authorization', `Bearer ${managerToken}`)
        .send({
          name: `Duplicate SKU Product ${ulid()}`,
          reason: 'Boundary duplicate SKU regression',
          initialVariant: {
            sku: 'BOUNDARY-A-001',
            name: 'Duplicate configuration',
          },
        })
        .expect(409);
      expect(JSON.stringify(response.body)).toContain('BOUNDARY-A-001');
    });

    it('returns canonical detail variants and media for tenant staff', async () => {
      const response = await request(server)
        .get(`/catalog/products/${productAPublished}`)
        .set('authorization', `Bearer ${managerToken}`)
        .expect(200);
      // The fixture variant carries a legacy stock hint of 4 but no
      // operational inventory row: the projection must read untracked, never 4.
      expect(response.body.variants).toEqual([
        expect.objectContaining({
          sku: 'BOUNDARY-A-001',
          price: 1250,
          availability: { tracked: false, sellable: false, quantity: null },
        }),
      ]);
      expect(response.body.variants[0].quantity).toBeUndefined();
      expect(response.body.media).toEqual([]);
    });

    it('includes draft and published products for unfiltered tenant list reads', async () => {
      const response = await request(server)
        .get('/catalog/products')
        .set('authorization', `Bearer ${managerToken}`)
        .expect(200);
      const ids = response.body.products.map((product: { id: string }) => product.id);
      expect(ids).toEqual(expect.arrayContaining([productAPublished, productADraft]));
      expect(response.body.pagination).toMatchObject({ page: 0, limit: 20 });
      expect(response.body.pagination.total).toBeGreaterThanOrEqual(2);
    });
  });
});
