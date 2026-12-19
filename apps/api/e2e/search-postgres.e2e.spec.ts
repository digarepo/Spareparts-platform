import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
});
