import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import { TokenService } from '../src/infrastructure/token.service';

describe('Catalog product media HTTP boundary', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;
  let originalDatabaseUrl: string | undefined;
  let mediaRoot = '';

  const tenantA = ulid();
  const tenantB = ulid();
  const productAPublished = ulid();
  const productADraft = ulid();
  const productBPublished = ulid();
  const assetAActive = ulid();
  const assetAPending = ulid();
  const assetADeleted = ulid();
  const assetBActive = ulid();
  const assetAConcurrent1 = ulid();
  const assetAConcurrent2 = ulid();
  const managerAIdentity = ulid();
  const managerAAccount = ulid();
  const managerBIdentity = ulid();
  const managerBAccount = ulid();

  let managerAToken: string;
  let managerBToken: string;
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
    managerAToken = await tokens.generateAccessToken({
      identityId: managerAIdentity,
      accountId: managerAAccount,
      scope: 'tenant',
      tenantId: tenantA,
    });
    managerBToken = await tokens.generateAccessToken({
      identityId: managerBIdentity,
      accountId: managerBAccount,
      scope: 'tenant',
      tenantId: tenantB,
    });
    customerToken = await tokens.generateAccessToken({
      identityId: ulid(),
      accountId: ulid(),
      scope: 'customer',
    });

    // Serving-endpoint coverage needs real object bytes where the filesystem
    // adapter resolves them. MEDIA_STORAGE_ROOT is read once at adapter
    // construction, so it is set before the module compiles.
    mediaRoot = mkdtempSync(join(tmpdir(), 'catalog-media-e2e-'));
    mkdirSync(join(mediaRoot, 'tenant', tenantA), { recursive: true });
    mkdirSync(join(mediaRoot, 'tenant', tenantB), { recursive: true });
    // Exactly 128 bytes: the seeded asset rows declare byte_size 128 and the
    // serving endpoint projects that value as the content-length.
    writeFileSync(join(mediaRoot, `tenant/${tenantA}/${assetAActive}`), Buffer.alloc(128, 7));
    writeFileSync(join(mediaRoot, `tenant/${tenantB}/${assetBActive}`), Buffer.alloc(128, 9));
    process.env.MEDIA_STORAGE_ROOT = mediaRoot;
    delete process.env.MEDIA_S3_BUCKET;

    originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    originalDatabaseUrl = undefined;
    server = app.getHttpServer();
  });

  afterAll(async () => {
    await app?.close();
    await privileged?.$disconnect();
    if (originalDatabaseUrl !== undefined) process.env.DATABASE_URL = originalDatabaseUrl;
    delete process.env.MEDIA_STORAGE_ROOT;
    if (mediaRoot) rmSync(mediaRoot, { recursive: true, force: true });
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
        (${tenantA}, 'Media Boundary Tenant A', 'active', now(), now()),
        (${tenantB}, 'Media Boundary Tenant B', 'active', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Identity" (id, email, "lifecycleStatusCode", "createdAt", "updatedAt") VALUES
        (${managerAIdentity}, 'media-manager-a@example.com', 'active', now(), now()),
        (${managerBIdentity}, 'media-manager-b@example.com', 'active', now(), now())`;
    await db.$executeRaw`
      INSERT INTO "Account" (id, "identityId", "scopeCode", "tenantId", "accountStatusCode", "createdAt", "updatedAt") VALUES
        (${managerAAccount}, ${managerAIdentity}, 'tenant', ${tenantA}, 'active', now(), now()),
        (${managerBAccount}, ${managerBIdentity}, 'tenant', ${tenantB}, 'active', now(), now())`;
    await db.$executeRawUnsafe(`
      INSERT INTO "Permission" (code, "scopeCode", action, description, "createdAt", "updatedAt") VALUES
        ('view:catalog', 'tenant', 'view', 'View tenant product catalog', now(), now()),
        ('act:catalog', 'tenant', 'act', 'Mutate tenant product catalog', now(), now())
      ON CONFLICT (code, "scopeCode") DO NOTHING
    `);
    await db.$executeRawUnsafe(`
      INSERT INTO "Role" (code, "scopeCode", name, description, "createdAt", "updatedAt") VALUES
        ('tenant_catalog_manager', 'tenant', 'Catalog Manager', 'Media fixture role', now(), now())
      ON CONFLICT (code) DO NOTHING
    `);
    await db.$executeRaw`
      INSERT INTO "RolePermission" (id, "roleCode", "permissionCode", "permissionScopeCode", reason) VALUES
        (${ulid()}, 'tenant_catalog_manager', 'view:catalog', 'tenant', 'media boundary fixture'),
        (${ulid()}, 'tenant_catalog_manager', 'act:catalog', 'tenant', 'media boundary fixture')
      ON CONFLICT ("roleCode", "permissionCode", "permissionScopeCode") DO NOTHING`;
    await db.$executeRaw`
      INSERT INTO "AccountRole" (id, "accountId", "roleCode", "assignedBy", reason, "assignedAt") VALUES
        (${ulid()}, ${managerAAccount}, 'tenant_catalog_manager', ${managerAAccount}, 'media boundary fixture', now()),
        (${ulid()}, ${managerBAccount}, 'tenant_catalog_manager', ${managerBAccount}, 'media boundary fixture', now())`;

    await db.$executeRaw`
      INSERT INTO "Product" (id, "tenantId", slug, name, status, description, "createdAt", "updatedAt") VALUES
        (${productAPublished}, ${tenantA}, 'media-a-published', 'Media A Published', 'published', 'tenant A published media fixture', now(), now()),
        (${productADraft}, ${tenantA}, 'media-a-draft', 'Media A Draft', 'draft', 'tenant A draft media fixture', now(), now()),
        (${productBPublished}, ${tenantB}, 'media-b-published', 'Media B Published', 'published', 'tenant B published media fixture', now(), now())`;

    await db.$executeRaw`
      INSERT INTO "media_assets" (id, tenant_id, kind, status, content_type, byte_size, object_key, alt_text, created_by, created_at, updated_at, deleted_at) VALUES
        (${assetAActive}, ${tenantA}, 'image', 'active', 'image/png', 128, ${`tenant/${tenantA}/${assetAActive}`}, 'active alt', ${managerAAccount}, now(), now(), null),
        (${assetAPending}, ${tenantA}, 'image', 'pending_upload', 'image/png', 128, ${`tenant/${tenantA}/${assetAPending}`}, 'pending alt', ${managerAAccount}, now(), now(), null),
        (${assetADeleted}, ${tenantA}, 'image', 'deleted', 'image/png', 128, ${`tenant/${tenantA}/${assetADeleted}`}, 'deleted alt', ${managerAAccount}, now(), now(), now()),
        (${assetBActive}, ${tenantB}, 'image', 'active', 'image/png', 128, ${`tenant/${tenantB}/${assetBActive}`}, 'tenant B alt', ${managerBAccount}, now(), now(), null),
        (${assetAConcurrent1}, ${tenantA}, 'image', 'active', 'image/png', 128, ${`tenant/${tenantA}/${assetAConcurrent1}`}, 'concurrent one', ${managerAAccount}, now(), now(), null),
        (${assetAConcurrent2}, ${tenantA}, 'image', 'active', 'image/png', 128, ${`tenant/${tenantA}/${assetAConcurrent2}`}, 'concurrent two', ${managerAAccount}, now(), now(), null)`;

    await db.$executeRaw`
      INSERT INTO "product_media" (id, tenant_id, product_id, media_asset_id, position, alt_text, created_at, updated_at) VALUES
        (${ulid()}, ${tenantA}, ${productAPublished}, ${assetAActive}, 0, 'public image alt', now(), now()),
        (${ulid()}, ${tenantA}, ${productAPublished}, ${assetAPending}, 1, 'pending image alt', now(), now()),
        (${ulid()}, ${tenantA}, ${productAPublished}, ${assetADeleted}, 2, 'deleted image alt', now(), now()),
        (${ulid()}, ${tenantA}, ${productADraft}, ${assetAActive}, 0, 'draft image alt', now(), now()),
        (${ulid()}, ${tenantB}, ${productBPublished}, ${assetBActive}, 0, 'tenant B image alt', now(), now())`;
  }

  it('provisions least-privilege media table grants for the application group role', async () => {
    const rows = await privileged.$queryRaw<Array<{ table_name: string; privilege_type: string }>>`
      SELECT table_name, privilege_type
      FROM information_schema.role_table_grants
      WHERE grantee = 'spareparts_app'
        AND table_name IN ('media_assets', 'product_media')
      ORDER BY table_name, privilege_type`;

    const privilegesFor = (table: string) =>
      rows.filter((row) => row.table_name === table).map((row) => row.privilege_type);
    expect(privilegesFor('media_assets')).toEqual(['INSERT', 'SELECT', 'UPDATE']);
    expect(privilegesFor('product_media')).toEqual(['DELETE', 'INSERT', 'SELECT', 'UPDATE']);
  });

  it('returns only active media on anonymous public product detail', async () => {
    const response = await request(server)
      .get(`/catalog/products/${productAPublished}`)
      .expect(200);

    expect(response.body.media).toHaveLength(1);
    expect(response.body.media[0]).toMatchObject({
      position: 0,
      altText: 'public image alt',
      asset: { id: assetAActive, status: 'active' },
    });
    // Public filesystem-backed media reads are same-origin proxy-relative
    // URLs (DEP153): the reverse proxy strips the `/api` prefix, so the URL
    // resolves on whichever host the browser is already on and satisfies the
    // strict production `img-src 'self'` CSP. Absolute API-host URLs are what
    // the CSP blocked in the staging acceptance defect.
    expect(response.body.media[0].asset.url).toBe(
      `/api/catalog/media-files/tenant/${tenantA}/${assetAActive}`,
    );
  });

  it('keeps authenticated customer product-media reads on the public posture', async () => {
    const response = await request(server)
      .get(`/catalog/products/${productAPublished}`)
      .set('authorization', `Bearer ${customerToken}`)
      .expect(200);

    expect(response.body.media).toHaveLength(1);
    expect(response.body.media[0].asset.id).toBe(assetAActive);
  });

  it('does not expose draft products or their media anonymously', async () => {
    await request(server).get(`/catalog/products/${productADraft}`).expect(404);
  });

  it('preserves tenant media visibility inside the owning tenant boundary', async () => {
    const response = await request(server)
      .get(`/catalog/products/${productAPublished}`)
      .set('authorization', `Bearer ${managerAToken}`)
      .expect(200);

    expect(response.body.media).toHaveLength(3);
    expect(response.body.media.map((entry: { asset: { id: string } }) => entry.asset.id)).toEqual([
      assetAActive,
      assetAPending,
      assetADeleted,
    ]);
  });

  it('serves active media object bytes anonymously under the public capability posture', async () => {
    const response = await request(server)
      .get(`/catalog/media-files/tenant/${tenantA}/${assetAActive}`)
      .expect(200);

    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['content-length']).toBe('128');
    expect(response.headers['cache-control']).toContain('public');
    expect(response.body).toHaveLength(128);
  });

  it('never serves pending or deleted assets through the public route', async () => {
    await request(server)
      .get(`/catalog/media-files/tenant/${tenantA}/${assetAPending}`)
      .expect(404);
    await request(server)
      .get(`/catalog/media-files/tenant/${tenantA}/${assetADeleted}`)
      .expect(404);
  });

  it('serializes concurrent attaches so batch uploads cannot collide on position', async () => {
    // Regression: two parallel attaches used to read the same taken
    // positions, both pick the same free slot and one of them died on the
    // (product_id, position) unique constraint with a 500. Multi-file batch
    // uploads hit exactly this interleaving. The attach transaction now
    // locks the product row, so both must succeed with distinct positions.
    const attach = (mediaAssetId: string) =>
      request(server)
        .post(`/catalog/products/${productADraft}/media`)
        .set('authorization', `Bearer ${managerAToken}`)
        .send({ mediaAssetId, altText: 'batch image', reason: 'e2e concurrent attach regression' });

    const [first, second] = await Promise.all([
      attach(assetAConcurrent1),
      attach(assetAConcurrent2),
    ]);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const rows = await privileged.$queryRaw<Array<{ media_asset_id: string; position: number }>>`
      SELECT media_asset_id, position FROM product_media
      WHERE product_id = ${productADraft}
        AND media_asset_id IN (${assetAConcurrent1}, ${assetAConcurrent2})
      ORDER BY position`;
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.position)).size).toBe(2);
  });

  it('keeps cross-tenant product media reads closed', async () => {
    await request(server)
      .get(`/catalog/products/${productAPublished}`)
      .set('authorization', `Bearer ${managerBToken}`)
      .expect(404);

    const own = await request(server)
      .get(`/catalog/products/${productBPublished}`)
      .set('authorization', `Bearer ${managerBToken}`)
      .expect(200);
    expect(own.body.media).toHaveLength(1);
    expect(own.body.media[0].asset.id).toBe(assetBActive);
  });
});
