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
 * Pagination correctness E2E for the inventory operational list and the
 * untracked-variant list.
 *
 * @remarks
 * Fixture shape follows the merchant acceptance directive exactly: 61
 * eligible tracked variants and 61 untracked variants in one store, plus a
 * second store with similar names. A 20-row page must demonstrate
 * 20/20/20/1 with no omissions, no duplicates, no cross-store rows, stable
 * deterministic ordering, authoritative totals and a working server-side
 * search that finds a final-page-only SKU from the first request.
 */
describe('Inventory pagination correctness E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;

  const tenantA = ulid();
  const tenantB = ulid();
  const productA = ulid();
  const productB = ulid();
  const managerIdentity = ulid();
  const managerAccount = ulid();

  const trackedVariantIds: string[] = [];
  const untrackedVariantIds: string[] = [];

  let token: string;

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
    token = await tokens.generateAccessToken({
      identityId: managerIdentity,
      accountId: managerAccount,
      scope: 'tenant',
      tenantId: tenantA,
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
        ('published', 'Published', 'Public and orderable', true, true, 2, now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await db.$executeRaw`
      INSERT INTO "Tenant" (id, name, status, "createdAt", "updatedAt") VALUES
        (${tenantA}, 'Pagination Tenant A', 'active', now(), now()),
        (${tenantB}, 'Pagination Tenant B', 'active', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${managerIdentity}, ${`pagination-manager-${tenantA}@example.com`}, 'active', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${managerAccount}, ${managerIdentity}, 'tenant', ${tenantA}, 'active', now(), now())`;
    await db.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:inventory', 'tenant', 'view', 'View tenant inventory', now(), now()),
        ('act:inventory', 'tenant', 'act', 'Mutate tenant inventory', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await db.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('tenant_inventory_manager', 'tenant', 'Inventory Manager', 'Inventory fixture role', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await db.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
        (${ulid()}, 'tenant_inventory_manager', 'view:inventory', 'tenant', 'pagination fixture'),
        (${ulid()}, 'tenant_inventory_manager', 'act:inventory', 'tenant', 'pagination fixture')
      ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;
    await db.$executeRaw`
      INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
        (${ulid()}, ${managerAccount}, 'tenant_inventory_manager', ${managerAccount}, 'pagination fixture', now())`;

    await db.$executeRaw`
      INSERT INTO "Product" (id, "tenantId", slug, name, status, description, "createdAt", "updatedAt") VALUES
        (${productA}, ${tenantA}, ${`pagination-a-${tenantA}`}, 'Pagination Product', 'published', 'tenant A product', now(), now()),
        (${productB}, ${tenantB}, ${`pagination-b-${tenantB}`}, 'Pagination Product', 'published', 'tenant B product', now(), now())`;

    // 61 tracked + 61 untracked variants in tenant A; a small similar-named
    // population in tenant B proves cross-store exclusion.
    for (let index = 1; index <= 61; index += 1) {
      const trackedId = ulid();
      const untrackedId = ulid();
      trackedVariantIds.push(trackedId);
      untrackedVariantIds.push(untrackedId);
      const suffix = String(index).padStart(3, '0');
      await db.$executeRaw`
        INSERT INTO "Variant" (id, "productId", "tenantId", sku, name, attributes, "createdAt", "updatedAt") VALUES
          (${trackedId}, ${productA}, ${tenantA}, ${`PG-A-TRACKED-${suffix}`}, ${`Pagination Variant ${suffix}`}, '{}'::jsonb, now(), now()),
          (${untrackedId}, ${productA}, ${tenantA}, ${`PG-A-UNTRACKED-${suffix}`}, ${`Pagination Variant ${suffix}`}, '{}'::jsonb, now(), now())`;
      await db.$executeRaw`
        INSERT INTO inventory_items (id, tenant_id, catalog_variant_id, on_hand_quantity, reserved_quantity, allocated_quantity, is_active, is_sellable, low_stock_threshold, created_at, updated_at) VALUES
          (${ulid()}, ${tenantA}, ${trackedId}, 10, 0, 0, true, true, NULL, now(), now())`;
    }
    // Part-number fixtures: one variant-level on the final-page tracked
    // variant, one product-level covering every variant of product A.
    await db.$executeRaw`
      INSERT INTO part_numbers (id, tenant_id, product_id, variant_id, kind, value, normalized_value, created_at, updated_at) VALUES
        (${ulid()}, ${tenantA}, ${productA}, ${trackedVariantIds[0]}, 'oem', 'PN-XY-4077', 'PNXY4077', now(), now()),
        (${ulid()}, ${tenantA}, ${productA}, NULL, 'aftermarket', 'BP-00-ZZ-9', 'BP00ZZ9', now(), now())`;

    for (let index = 1; index <= 3; index += 1) {
      const suffix = String(index).padStart(3, '0');
      const otherId = ulid();
      await db.$executeRaw`
        INSERT INTO "Variant" (id, "productId", "tenantId", sku, name, attributes, "createdAt", "updatedAt") VALUES
          (${otherId}, ${productB}, ${tenantB}, ${`PG-A-TRACKED-${suffix}`}, ${`Pagination Variant ${suffix}`}, '{}'::jsonb, now(), now())`;
      await db.$executeRaw`
        INSERT INTO inventory_items (id, tenant_id, catalog_variant_id, on_hand_quantity, reserved_quantity, allocated_quantity, is_active, is_sellable, low_stock_threshold, created_at, updated_at) VALUES
          (${ulid()}, ${tenantB}, ${otherId}, 10, 0, 0, true, true, NULL, now(), now())`;
    }
  }

  it('traverses the tracked list in 20/20/20/1 pages with no omissions or duplicates', async () => {
    const seen = new Set<string>();
    const pageSizes: number[] = [];
    for (let page = 1; page <= 4; page += 1) {
      const response = await request(server)
        .get(`/inventory?page=${page}&limit=20`)
        .set('authorization', `Bearer ${token}`)
        .expect(200);
      expect(response.body.pagination.total).toBe(61);
      expect(response.body.pagination.totalPages).toBe(4);
      pageSizes.push(response.body.items.length);
      for (const item of response.body.items) {
        expect(seen.has(item.catalogVariantId)).toBe(false);
        seen.add(item.catalogVariantId);
      }
    }
    expect(pageSizes).toEqual([20, 20, 20, 1]);
    expect(seen.size).toBe(61);
    for (const id of trackedVariantIds) {
      expect(seen.has(id)).toBe(true);
    }
  });

  it('excludes cross-store rows even with identical SKUs and names', async () => {
    const response = await request(server)
      .get('/inventory?page=1&limit=100')
      .set('authorization', `Bearer ${token}`)
      .expect(200);
    expect(response.body.pagination.total).toBe(61);
    for (const item of response.body.items) {
      expect(trackedVariantIds).toContain(item.catalogVariantId);
    }
  });

  it('traverses untracked variants in 20/20/20/1 pages with authoritative totals', async () => {
    const seen = new Set<string>();
    const pageSizes: number[] = [];
    for (let page = 1; page <= 4; page += 1) {
      const response = await request(server)
        .get(`/inventory/untracked-variants?page=${page}&limit=20`)
        .set('authorization', `Bearer ${token}`)
        .expect(200);
      expect(response.body.pagination.total).toBe(61);
      expect(response.body.pagination.totalPages).toBe(4);
      pageSizes.push(response.body.items.length);
      for (const item of response.body.items) {
        expect(seen.has(item.catalogVariantId)).toBe(false);
        seen.add(item.catalogVariantId);
      }
    }
    expect(pageSizes).toEqual([20, 20, 20, 1]);
    expect(seen.size).toBe(61);
    for (const id of untrackedVariantIds) {
      expect(seen.has(id)).toBe(true);
    }
  });

  it('finds a final-page-only SKU from the first search request', async () => {
    // PG-A-TRACKED-001 is the oldest fixture row, so it lands on the final
    // page of a created-at-descending unfiltered traversal.
    const unfiltered = await request(server)
      .get('/inventory?page=1&limit=20')
      .set('authorization', `Bearer ${token}`)
      .expect(200);
    const firstPageSkus = unfiltered.body.items.map((item: { sku: string }) => item.sku);
    expect(firstPageSkus).not.toContain('PG-A-TRACKED-001');

    const searched = await request(server)
      .get('/inventory?search=PG-A-TRACKED-001&page=1&limit=20')
      .set('authorization', `Bearer ${token}`)
      .expect(200);
    expect(searched.body.pagination.total).toBe(1);
    expect(searched.body.items[0]?.sku).toBe('PG-A-TRACKED-001');

    const untrackedSearch = await request(server)
      .get('/inventory/untracked-variants?search=PG-A-UNTRACKED-001&page=1&limit=20')
      .set('authorization', `Bearer ${token}`)
      .expect(200);
    expect(untrackedSearch.body.pagination.total).toBe(1);
    expect(untrackedSearch.body.items[0]?.sku).toBe('PG-A-UNTRACKED-001');
  });

  it('finds variants by variant-level and product-level part numbers', async () => {
    // Separator-insensitive: the stored form is PN-XY-4077, normalized PNXY4077.
    const byVariantPart = await request(server)
      .get('/inventory?search=pnxy40&page=1&limit=20')
      .set('authorization', `Bearer ${token}`)
      .expect(200);
    expect(byVariantPart.body.pagination.total).toBe(1);
    expect(byVariantPart.body.items[0]?.catalogVariantId).toBe(trackedVariantIds[0]);

    // Product-level part numbers reach every variant of the product.
    const byProductPart = await request(server)
      .get('/inventory?search=BP00ZZ9&page=1&limit=20')
      .set('authorization', `Bearer ${token}`)
      .expect(200);
    expect(byProductPart.body.pagination.total).toBe(61);

    const untrackedByPart = await request(server)
      .get('/inventory/untracked-variants?search=bp00zz9&page=1&limit=20')
      .set('authorization', `Bearer ${token}`)
      .expect(200);
    expect(untrackedByPart.body.pagination.total).toBe(61);
  });

  it('honours the sellable-only filter in totals and rows', async () => {
    const response = await request(server)
      .get('/inventory?sellable=true&page=1&limit=20')
      .set('authorization', `Bearer ${token}`)
      .expect(200);
    expect(response.body.pagination.total).toBe(61);
    for (const item of response.body.items) {
      expect(item.status.isSellable).toBe(true);
      expect(item.status.isActive).toBe(true);
    }
  });

  it('keeps ordering deterministic across repeated page reads', async () => {
    const first = await request(server)
      .get('/inventory?page=2&limit=20')
      .set('authorization', `Bearer ${token}`)
      .expect(200);
    const second = await request(server)
      .get('/inventory?page=2&limit=20')
      .set('authorization', `Bearer ${token}`)
      .expect(200);
    expect(first.body.items.map((item: { inventoryId: string }) => item.inventoryId)).toEqual(
      second.body.items.map((item: { inventoryId: string }) => item.inventoryId),
    );
  });

  it('reports an authoritative total when the page window overshoots', async () => {
    const response = await request(server)
      .get('/inventory/untracked-variants?page=9&limit=20')
      .set('authorization', `Bearer ${token}`)
      .expect(200);
    expect(response.body.items).toHaveLength(0);
    expect(response.body.pagination.total).toBe(61);
  });
});
