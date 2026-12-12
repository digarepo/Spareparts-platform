import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import type { z } from 'zod';
import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import {
  ProductViewSchema,
  ProductListViewSchema,
  VariantListViewSchema,
  TaxonomyListViewSchema,
} from '../../storefront/app/lib/contracts/catalog.views';
import {
  CartSessionResponseSchema,
  SyncCartResponseSchema,
  CartValidationReportSchema,
} from '../../storefront/app/lib/contracts/cart.views';

/**
 * Producer/consumer contract conformance (TEST14-003).
 *
 * Live API responses are validated against the exact zod schemas the
 * storefront parses with at its boundary. A drift in either direction —
 * renamed field, changed type, dropped key — fails here instead of
 * surfacing as a storefront ContractValidationError in production.
 */
describe('API contract conformance E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let prisma: PrismaClient;

  let tenantId: string;
  let productId: string;
  let variantId: string;

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('DATABASE_URL/SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    prisma = createPrismaClient(adminDatabaseUrl);
    await prisma.$connect();
    await seedFixtures();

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
    await prisma?.$disconnect();
  });

  async function seedFixtures(): Promise<void> {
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

    tenantId = ulid();
    productId = ulid();
    variantId = ulid();
    const taxonomyId = ulid();

    await prisma.tenant.create({
      data: { id: tenantId, name: `Contract Seller ${tenantId.slice(-6)}` },
    });
    await prisma.taxonomy.create({
      data: { id: taxonomyId, tenantId, isPlatformOwned: false, label: 'Contract Braking' },
    });
    await prisma.product.create({
      data: {
        id: productId,
        tenantId,
        status: 'published',
        slug: `contract-product-${productId.slice(-8).toLowerCase()}`,
        name: 'Contract Brake Pads',
        description: 'Contract conformance fixture',
        publishedAt: new Date(),
      },
    });
    await prisma.variant.create({
      data: {
        id: variantId,
        productId,
        tenantId,
        sku: `CT-${variantId.slice(-8)}`,
        name: 'Standard',
        attributes: { price: 1500, stock: 5 },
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
    await prisma.productTaxonomy.create({
      data: { productId, taxonomyId, tenantId },
    });
  }

  function expectConforms(schema: z.ZodType, body: unknown, endpoint: string): void {
    const result = schema.safeParse(body);
    if (!result.success) {
      const issues = result.error.issues
        .slice(0, 8)
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; ');
      throw new Error(`${endpoint} does not conform to the storefront contract: ${issues}`);
    }
  }

  it('GET /catalog/products conforms to the storefront list schema', async () => {
    const response = await request(server).get('/catalog/products').expect(200);
    expectConforms(ProductListViewSchema, response.body, 'GET /catalog/products');
    expect(
      (response.body.products as { id: string }[]).some((product) => product.id === productId),
    ).toBe(true);
  });

  it('GET /catalog/products/:id conforms to the storefront product schema', async () => {
    const response = await request(server).get(`/catalog/products/${productId}`).expect(200);
    expectConforms(ProductViewSchema, response.body, 'GET /catalog/products/:id');
  });

  it('GET /catalog/products/:id/variants conforms to the storefront variant list schema', async () => {
    const response = await request(server)
      .get(`/catalog/products/${productId}/variants`)
      .expect(200);
    expectConforms(VariantListViewSchema, response.body, 'GET /catalog/products/:id/variants');
  });

  it('GET /catalog/taxonomies conforms to the storefront taxonomy list schema', async () => {
    const response = await request(server).get('/catalog/taxonomies').expect(200);
    expectConforms(TaxonomyListViewSchema, response.body, 'GET /catalog/taxonomies');
  });

  it('POST /carts/session conforms to the cart session schema', async () => {
    const response = await request(server).post('/carts/session').expect(200);
    expectConforms(CartSessionResponseSchema, response.body, 'POST /carts/session');
  });

  it('cart sync and validation conform to the storefront cart schemas', async () => {
    const session = await request(server).post('/carts/session').expect(200);
    const sessionToken = session.body.sessionToken as string;
    expect(sessionToken).toBeTruthy();

    const sync = await request(server)
      .put('/carts/lines')
      .set('x-cart-session', sessionToken)
      .send({ lines: [{ variantId, quantity: 2 }] })
      .expect(200);
    expectConforms(SyncCartResponseSchema, sync.body, 'PUT /carts/lines');

    const validation = await request(server)
      .get('/carts/validate')
      .set('x-cart-session', sessionToken)
      .expect(200);
    expectConforms(CartValidationReportSchema, validation.body, 'GET /carts/validate');
  });
});
