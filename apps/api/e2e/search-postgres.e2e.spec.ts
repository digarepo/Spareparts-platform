import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { AppModule } from '../src/app.module';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import { TokenService } from '../src/infrastructure/token.service';
import { AuthContextManager } from '../src/prisma/auth-context.extension';
import { PrismaService } from '../src/prisma/prisma.service';
import { AuthService } from '../src/auth/auth.service';
import { enqueueSearchProjection } from '../src/prisma/search-projection-queue';

/**
 * PostgreSQL search provider HTTP boundary coverage.
 *
 * Unlike the search boundary suite, this file does not override
 * SEARCH_ADAPTER. The application executes the real PostgreSQL provider
 * through the restricted application role, so anonymous public-read context,
 * tenant isolation, platform visibility, and database RLS are all exercised
 * together.
 */
describe('PostgreSQL search provider HTTP boundary', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let privileged: PrismaClient;
  let originalDatabaseUrl: string | undefined;
  let originalSearchProvider: string | undefined;

  const tenantA = ulid();
  const tenantB = ulid();
  const tenantAPublished = ulid();
  const tenantADraft = ulid();
  const tenantBPublished = ulid();
  const tenantBDraft = ulid();

  let tenantAToken: string;
  let tenantBToken: string;
  let customerToken: string;
  let platformToken: string;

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
    tenantAToken = await tokens.generateAccessToken({
      identityId: ulid(),
      accountId: ulid(),
      scope: 'tenant',
      tenantId: tenantA,
    });
    tenantBToken = await tokens.generateAccessToken({
      identityId: ulid(),
      accountId: ulid(),
      scope: 'tenant',
      tenantId: tenantB,
    });
    customerToken = await tokens.generateAccessToken({
      identityId: ulid(),
      accountId: ulid(),
      scope: 'customer',
    });
    platformToken = await tokens.generateAccessToken({
      identityId: ulid(),
      accountId: ulid(),
      scope: 'platform',
    });

    originalDatabaseUrl = process.env.DATABASE_URL;
    originalSearchProvider = process.env.SEARCH_PROVIDER;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    process.env.SEARCH_PROVIDER = 'postgres';

    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    server = app.getHttpServer();
  });

  afterAll(async () => {
    await app?.close();
    await privileged?.$disconnect();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalSearchProvider === undefined) delete process.env.SEARCH_PROVIDER;
    else process.env.SEARCH_PROVIDER = originalSearchProvider;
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
        (${tenantA}, 'Postgres Search Tenant A', 'active', now(), now()),
        (${tenantB}, 'Postgres Search Tenant B', 'active', now(), now())`;

    await db.$executeRaw`
      INSERT INTO "Product" (id, "tenantId", slug, name, status, description, "createdAt", "updatedAt") VALUES
        (${tenantAPublished}, ${tenantA}, 'zxsearch-alpha-public', 'ZxSearch Alpha Public', 'published', 'tenant A public search fixture', now(), now()),
        (${tenantADraft}, ${tenantA}, 'zxsearch-alpha-draft', 'ZxSearch Alpha Draft', 'draft', 'tenant A draft search fixture', now(), now()),
        (${tenantBPublished}, ${tenantB}, 'zxsearch-rival-public', 'ZxSearchRival Public', 'published', 'tenant B public search fixture', now(), now()),
        (${tenantBDraft}, ${tenantB}, 'zxsearch-rival-draft', 'ZxSearchRival Draft', 'draft', 'tenant B draft search fixture', now(), now())`;
  }

  function resultIds(body: { results: Array<{ productId: string }> }): string[] {
    return body.results.map((result) => result.productId);
  }

  it('returns HTTP 200 and only published products for anonymous search', async () => {
    const response = await request(server).get('/search/products?query=zxsearch').expect(200);

    expect(response.body.pagination.total).toBe(2);
    expect(new Set(resultIds(response.body))).toEqual(
      new Set([tenantAPublished, tenantBPublished]),
    );
    expect(
      response.body.results.every((result: { status: string }) => result.status === 'published'),
    ).toBe(true);
    expect(resultIds(response.body)).not.toContain(tenantADraft);
    expect(resultIds(response.body)).not.toContain(tenantBDraft);
  });

  it('does not infer tenant or visibility authority from client query input', async () => {
    const response = await request(server)
      .get(`/search/products?query=zxsearch&tenantId=${tenantB}&scope=platform`)
      .expect(200);

    expect(new Set(resultIds(response.body))).toEqual(
      new Set([tenantAPublished, tenantBPublished]),
    );
    expect(resultIds(response.body)).not.toContain(tenantBDraft);
  });

  it('keeps authenticated customer search on public visibility', async () => {
    const response = await request(server)
      .get('/search/products?query=zxsearch')
      .set('authorization', `Bearer ${customerToken}`)
      .expect(200);

    expect(new Set(resultIds(response.body))).toEqual(
      new Set([tenantAPublished, tenantBPublished]),
    );
    expect(
      response.body.results.every((result: { status: string }) => result.status === 'published'),
    ).toBe(true);
  });

  it('preserves merchant tenant context and excludes other tenants', async () => {
    const response = await request(server)
      .get('/search/products?query=zxsearch')
      .set('authorization', `Bearer ${tenantAToken}`)
      .expect(200);

    expect(new Set(resultIds(response.body))).toEqual(new Set([tenantAPublished, tenantADraft]));
    expect(resultIds(response.body)).not.toContain(tenantBPublished);
    expect(resultIds(response.body)).not.toContain(tenantBDraft);
  });

  it('denies cross-tenant discovery even when the attacker knows the query text', async () => {
    const response = await request(server)
      .get('/search/products?query=zxsearchrival')
      .set('authorization', `Bearer ${tenantAToken}`)
      .expect(200);

    expect(response.body.pagination.total).toBe(0);
    expect(response.body.results).toEqual([]);

    const tenantBResponse = await request(server)
      .get('/search/products?query=zxsearchrival')
      .set('authorization', `Bearer ${tenantBToken}`)
      .expect(200);
    expect(new Set(resultIds(tenantBResponse.body))).toEqual(
      new Set([tenantBPublished, tenantBDraft]),
    );
  });

  it('preserves authorized platform visibility across tenants and statuses', async () => {
    const response = await request(server)
      .get('/search/products?query=zxsearch')
      .set('authorization', `Bearer ${platformToken}`)
      .expect(200);

    expect(new Set(resultIds(response.body))).toEqual(
      new Set([tenantAPublished, tenantADraft, tenantBPublished, tenantBDraft]),
    );
  });

  it('confines public raw-read admission to the explicit server-side transaction scope', async () => {
    const db = app.get(PrismaService).db as unknown as PrismaClient;

    const visibility = await AuthContextManager.withPublicReadContext(
      async () =>
        await AuthContextManager.withRlsTransaction(db, async (tx) => {
          const raw = tx as Pick<PrismaClient, '$queryRawUnsafe'>;
          const publishedRows = await raw.$queryRawUnsafe<Array<{ id: string }>>(
            'SELECT id FROM "Product" WHERE id = $1',
            tenantAPublished,
          );
          const draftRows = await raw.$queryRawUnsafe<Array<{ id: string }>>(
            'SELECT id FROM "Product" WHERE id = $1',
            tenantADraft,
          );
          return { publishedRows, draftRows };
        }),
      { allowTransactionalRawReads: true },
    );

    expect(visibility.publishedRows).toEqual([{ id: tenantAPublished }]);
    expect(visibility.draftRows).toEqual([]);

    await expect(
      AuthContextManager.withPublicReadContext(async () => {
        await AuthContextManager.withRlsTransaction(db, async (tx) => {
          await (tx as Pick<PrismaClient, '$queryRawUnsafe'>).$queryRawUnsafe(
            'SELECT id FROM "Product" LIMIT 1',
          );
        });
      }),
    ).rejects.toThrow('not permitted in public read context');
  });

  it('does not admit writes through the public raw-read transaction capability', async () => {
    const db = app.get(PrismaService).db as unknown as PrismaClient;

    await expect(
      AuthContextManager.withPublicReadContext(
        async () => {
          await AuthContextManager.withRlsTransaction(db, async (tx) => {
            await (tx as Pick<PrismaClient, '$executeRawUnsafe'>).$executeRawUnsafe(
              'UPDATE "Product" SET name = $1 WHERE id = $2',
              'unauthorized raw write',
              tenantAPublished,
            );
          });
        },
        { allowTransactionalRawReads: true },
      ),
    ).rejects.toThrow('not permitted in public read context');

    const rows = await privileged.$queryRaw<Array<{ name: string }>>`
      SELECT name FROM "Product" WHERE id = ${tenantAPublished}`;
    expect(rows[0]?.name).toBe('ZxSearch Alpha Public');
  });

  it('does not leak or overwrite authorization context across concurrent requests', async () => {
    for (let round = 0; round < 10; round += 1) {
      const [anonymous, tenant, customer, platform] = await Promise.all([
        request(server).get('/search/products?query=zxsearch'),
        request(server)
          .get('/search/products?query=zxsearch')
          .set('authorization', `Bearer ${tenantAToken}`),
        request(server)
          .get('/search/products?query=zxsearch')
          .set('authorization', `Bearer ${customerToken}`),
        request(server)
          .get('/search/products?query=zxsearch')
          .set('authorization', `Bearer ${platformToken}`),
      ]);

      for (const [label, response] of Object.entries({ anonymous, tenant, customer, platform })) {
        if (response.status !== 200) {
          throw new Error(
            `${label} concurrent search round ${round} returned ${response.status}: ${JSON.stringify(response.body)}`,
          );
        }
      }
      expect(new Set(resultIds(anonymous.body))).toEqual(
        new Set([tenantAPublished, tenantBPublished]),
      );
      expect(new Set(resultIds(tenant.body))).toEqual(new Set([tenantAPublished, tenantADraft]));
      expect(new Set(resultIds(customer.body))).toEqual(
        new Set([tenantAPublished, tenantBPublished]),
      );
      expect(new Set(resultIds(platform.body))).toEqual(
        new Set([tenantAPublished, tenantADraft, tenantBPublished, tenantBDraft]),
      );
    }
  });

  describe('PostgreSQL provider observability posture', () => {
    function governancespy(permissions: string[]) {
      return vi
        .spyOn(app.get(AuthService), 'getAuthorizationContext')
        .mockResolvedValue({ roles: ['test-platform'], permissions } as never);
    }

    afterEach(() => vi.restoreAllMocks());

    it('reports the postgres provider in governed index status', async () => {
      governancespy(['view:search-governance']);
      const response = await request(server)
        .get('/admin/search/index-status')
        .set('authorization', `Bearer ${platformToken}`)
        .expect(200);
      expect(response.body.provider).toBe('postgres');
      expect(response.body.warnings).toEqual([]);
    });

    it('rejects governed reindex server-side under the postgres provider', async () => {
      governancespy(['act:search-governance']);
      const response = await request(server)
        .post('/admin/search/reindex')
        .set('authorization', `Bearer ${platformToken}`)
        .send({
          entityType: 'product',
          reason: 'postgres provider rejection test',
          expectedIndexName: 'spareparts-products',
          expectedVersion: 1,
          confirmation: 'REINDEX spareparts-products v1',
        })
        .expect(409);
      expect(JSON.stringify(response.body)).toContain('PostgreSQL');

      const metadata = await privileged.searchIndexMetadata.findMany({
        where: { indexName: 'spareparts-products' },
      });
      expect(metadata).toEqual([]);
    });

    it('rejects governed index drop server-side under the postgres provider', async () => {
      governancespy(['act:search-governance']);
      await request(server)
        .post('/admin/search/indexes/drop')
        .set('authorization', `Bearer ${platformToken}`)
        .send({
          entityType: 'product',
          reason: 'postgres provider rejection test',
          expectedVersion: 1,
          confirmation: 'DROP spareparts-products v1',
        })
        .expect(409);
    });

    it('preserves synonym and relevance governance under the postgres provider', async () => {
      governancespy(['view:search-governance', 'act:search-governance']);
      const response = await request(server)
        .post('/admin/search/synonyms')
        .set('authorization', `Bearer ${platformToken}`)
        .send({
          scope: 'global',
          key: 'zxpostgres-synonym',
          terms: ['brake', 'braking'],
          reason: 'postgres provider synonym preservation test',
        })
        .expect(201);
      expect(response.body).toMatchObject({ configType: 'synonym', version: 1, status: 'active' });

      const listed = await request(server)
        .get('/admin/search/configuration?scope=global')
        .set('authorization', `Bearer ${platformToken}`)
        .expect(200);
      expect(
        listed.body.configurations.some(
          (row: { key: string }) => row.key === 'zxpostgres-synonym',
        ),
      ).toBe(true);
    });

    it('skips projection enqueue under postgres and enqueues under elasticsearch', async () => {
      const productId = ulid();
      const db = app.get(PrismaService).db as unknown as PrismaClient;

      const systemContext = {
        accountId: 'search-projection-enqueue-test',
        scope: 'system',
        identityId: 'search-projection-enqueue-test',
        isInternalSystem: true as const,
        systemType: 'cron' as const,
        reason: 'projection enqueue provider behavior verification',
      };
      const enqueueOnce = async () =>
        await AuthContextManager.withContext(systemContext as never, async () => {
          await AuthContextManager.withRlsTransaction(db, async (tx) => {
            await enqueueSearchProjection(tx as never, [
              { productId, tenantId: tenantA, trigger: 'catalog_updated' },
            ]);
          });
        });

      expect(process.env.SEARCH_PROVIDER).toBe('postgres');
      await enqueueOnce();
      expect(
        await privileged.searchProjectionQueue.findMany({ where: { productId } }),
      ).toEqual([]);

      // Simulates the post-transition deployment: once the elasticsearch
      // provider is active, the same write path enqueues projection events
      // that the sync sweep drains after the governed reindex completes.
      process.env.SEARCH_PROVIDER = 'elasticsearch';
      try {
        await enqueueOnce();
      } finally {
        process.env.SEARCH_PROVIDER = 'postgres';
      }
      const rows = await privileged.searchProjectionQueue.findMany({ where: { productId } });
      expect(rows).toHaveLength(1);
      await privileged.searchProjectionQueue.deleteMany({ where: { productId } });
    });

    it('bounds the connectivity probe executor to SELECT 1', async () => {
      const probe = app.get(PrismaService).connectivityProbe;
      await expect(probe.$queryRawUnsafe('SELECT 1')).resolves.toBeDefined();
      await expect(probe.$queryRawUnsafe('SELECT id FROM "Product" LIMIT 1')).rejects.toThrow(
        'bounded to SELECT 1',
      );
      await expect(probe.$queryRawUnsafe('select 1', 'unexpected-parameter')).rejects.toThrow(
        'bounded to SELECT 1',
      );
    });

    it('probes search health through the real connectivity wiring and labels the provider', async () => {
      governancespy(['view:system-health']);
      const response = await request(server)
        .get('/admin/system/health')
        .set('authorization', `Bearer ${platformToken}`)
        .expect(200);
      const searchDependency = response.body.dependencies.find(
        (dependency: { id: string }) => dependency.id === 'search',
      );
      expect(searchDependency).toMatchObject({
        label: 'Search (PostgreSQL)',
        status: 'ok',
      });
    });
  });
});
