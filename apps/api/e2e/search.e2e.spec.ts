import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { Logger, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { ulid } from 'ulid';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { ApiExceptionFilter } from '../src/http/api-exception.filter';
import { TokenService } from '../src/infrastructure/token.service';
import { SEARCH_ADAPTER } from '../src/modules/search/search.module';

function resultEnvelope(input: {
  productId: string;
  tenantId: string;
  status: 'draft' | 'published' | 'inactive';
}) {
  return {
    authoritative: false as const,
    consistency: 'eventual' as const,
    asOf: new Date().toISOString(),
    warnings: [],
    results: [
      {
        entityType: 'product' as const,
        productId: input.productId,
        tenantId: input.tenantId,
        slug: 'brake-pad',
        name: 'Brake Pad',
        status: input.status,
        categoryIds: [],
        score: 1,
        explanation: {
          matchedFields: ['name' as const],
          rankingFactors: ['text_match' as const],
          deterministicTieBreaker: 'product_id' as const,
        },
      },
    ],
    pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
  };
}

describe('Search API boundary E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;
  let prisma: PrismaClient;
  let tenantToken: string;
  let platformToken: string;
  let tenantId: string;
  let originalSearchProvider: string | undefined;
  const searchProducts = vi.fn();
  const adapter = {
    searchProducts,
    ping: vi.fn().mockResolvedValue(undefined),
    createProductIndex: vi.fn().mockResolvedValue(undefined),
    indexProductDocuments: vi.fn().mockResolvedValue(undefined),
    swapProductIndexAlias: vi.fn().mockResolvedValue(undefined),
    countIndexDocuments: vi.fn().mockResolvedValue(0),
    productMappingHash: vi.fn().mockReturnValue('test-mapping-hash'),
  };

  beforeAll(async () => {
    const adminDatabaseUrl = process.env.SEED_DATABASE_URL || process.env.DATABASE_URL;
    const restrictedDatabaseUrl = process.env.TEST_DATABASE_URL;
    if (!adminDatabaseUrl || !restrictedDatabaseUrl) {
      throw new Error('DATABASE_URL/SEED_DATABASE_URL and TEST_DATABASE_URL are required');
    }
    prisma = createPrismaClient(adminDatabaseUrl);
    await prisma.$connect();

    tenantId = ulid();
    const tokens = new TokenService();
    tenantToken = await tokens.generateAccessToken({
      identityId: ulid(),
      accountId: ulid(),
      scope: 'tenant',
      tenantId,
    });
    platformToken = await tokens.generateAccessToken({
      identityId: ulid(),
      accountId: ulid(),
      scope: 'platform',
    });

    const originalDatabaseUrl = process.env.DATABASE_URL;
    originalSearchProvider = process.env.SEARCH_PROVIDER;
    process.env.DATABASE_URL = restrictedDatabaseUrl;
    // Index lifecycle governance (reindex) is only supported under the
    // Elasticsearch provider; this suite exercises that lifecycle through a
    // mocked adapter, so the provider token must resolve accordingly.
    process.env.SEARCH_PROVIDER = 'elasticsearch';
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SEARCH_ADAPTER)
      .useValue(adapter)
      .compile();
    vi.spyOn(moduleFixture.get(AuthService), 'getAuthorizationContext').mockResolvedValue({
      roles: ['test-platform'],
      permissions: ['view:search-governance', 'act:search-governance'],
    });
    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    process.env.DATABASE_URL = originalDatabaseUrl;
    server = app.getHttpServer();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
    if (originalSearchProvider === undefined) delete process.env.SEARCH_PROVIDER;
    else process.env.SEARCH_PROVIDER = originalSearchProvider;
  });

  it('executes anonymous customer discovery without inferring context from query input', async () => {
    searchProducts.mockReset();
    searchProducts.mockResolvedValue(
      resultEnvelope({ productId: ulid(), tenantId: ulid(), status: 'published' }),
    );
    const response = await request(server)
      .get('/search?query=brake&page=1&limit=10&tenantId=attacker-controlled')
      .expect(200);
    expect(response.body.authoritative).toBe(false);
    expect(response.body.consistency).toBe('eventual');
    expect(searchProducts).toHaveBeenCalledWith(
      expect.objectContaining({
        context: { scope: 'customer', actorId: 'anonymous' },
        query: expect.objectContaining({ query: 'brake', page: 1, limit: 10 }),
      }),
    );
  });

  it('derives tenant search visibility exclusively from the verified token', async () => {
    searchProducts.mockReset();
    searchProducts.mockResolvedValue(
      resultEnvelope({ productId: ulid(), tenantId, status: 'draft' }),
    );
    await request(server)
      .get('/search/products?query=brake&tenantId=attacker-controlled')
      .set('authorization', `Bearer ${tenantToken}`)
      .expect(200);
    expect(searchProducts).toHaveBeenCalledWith(
      expect.objectContaining({
        context: expect.objectContaining({ scope: 'tenant', tenantId }),
      }),
    );
  });

  it('rejects unsafe blank discovery and invalid credentials explicitly', async () => {
    await request(server).get('/search?query=').expect(400);
    await request(server)
      .get(`/search?query=brake&attributes=${encodeURIComponent('{invalid')}`)
      .expect(400);
    await request(server)
      .get('/search?query=brake')
      .set('authorization', 'Bearer invalid-token')
      .expect(401);
  });

  it('degrades only search when the search provider fails and logs safe diagnostics', async () => {
    searchProducts.mockReset();
    searchProducts.mockRejectedValueOnce(
      new Error('elasticsearch unavailable while executing brake'),
    );
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const response = await request(server)
        .get('/search?query=brake')
        .set('x-correlation-id', 'corr-search-http-test')
        .expect(503);
      expect(response.body.error.message).toBe('Search is temporarily unavailable');
      expect(response.body.error.message).not.toContain('brake');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        'Search provider execution failed',
        expect.objectContaining({
          provider: 'elasticsearch',
          correlationId: 'corr-search-http-test',
          errorName: 'Error',
          errorMessage: expect.not.stringContaining('brake'),
        }),
      );
      expect(response.headers['x-correlation-id']).toBe('corr-search-http-test');
    } finally {
      warn.mockRestore();
    }
    await request(server).get('/health').expect(200);
  });

  it('rejects search governance for anonymous and tenant actors', async () => {
    await request(server)
      .post('/admin/search/synonyms')
      .send({
        scope: 'global',
        key: 'brakes',
        terms: ['brake', 'braking'],
        reason: 'tested governance',
      })
      .expect(401);
    await request(server)
      .post('/admin/search/synonyms')
      .set('authorization', `Bearer ${tenantToken}`)
      .send({
        scope: 'global',
        key: 'brakes',
        terms: ['brake', 'braking'],
        reason: 'tested governance',
      })
      .expect(403);
  });

  it('writes governed synonym versions and immutable audit entries for platform actors', async () => {
    const first = await request(server)
      .post('/admin/search/synonyms')
      .set('authorization', `Bearer ${platformToken}`)
      .send({
        scope: 'global',
        key: 'brakes',
        terms: ['brake', 'braking'],
        reason: 'phase nine governed synonym test',
      })
      .expect(201);
    expect(first.body).toMatchObject({
      scope: 'global',
      configType: 'synonym',
      key: 'brakes',
      version: 1,
      status: 'active',
    });

    const second = await request(server)
      .post('/admin/search/synonyms')
      .set('authorization', `Bearer ${platformToken}`)
      .send({
        scope: 'global',
        key: 'brakes',
        terms: ['brake', 'brake pad'],
        reason: 'phase nine governed synonym replacement',
      })
      .expect(201);
    expect(second.body.version).toBe(2);

    const rows = await prisma.searchRelevanceConfig.findMany({
      where: { key: 'brakes' },
      orderBy: { version: 'asc' },
    });
    expect(rows.map((row) => row.status)).toEqual(['superseded', 'active']);
    const audits = await prisma.searchAuditLog.findMany({
      where: { entityType: 'search_relevance_config', changeType: 'synonym_updated' },
    });
    expect(audits).toHaveLength(2);
    expect(audits[0]?.reason).toContain('governed synonym');
  });

  it('performs a governed rebuild metadata lifecycle without touching authoritative catalog state', async () => {
    const response = await request(server)
      .post('/admin/search/reindex')
      .set('authorization', `Bearer ${platformToken}`)
      .send({
        entityType: 'product',
        reason: 'phase nine rebuild audit test',
        expectedIndexName: 'spareparts-products',
        expectedVersion: 1,
        confirmation: 'REINDEX spareparts-products v1',
      })
      .expect(201);
    expect(response.body).toMatchObject({ state: 'ready', indexedDocuments: 0, version: 1 });
    expect(adapter.createProductIndex).toHaveBeenCalledWith('spareparts-products-v1');
    expect(adapter.swapProductIndexAlias).toHaveBeenCalledWith(
      'spareparts-products',
      'spareparts-products-v1',
    );

    const metadata = await prisma.searchIndexMetadata.findFirst({
      where: { indexName: 'spareparts-products' },
    });
    expect(metadata).toMatchObject({ active: true, rebuildState: 'ready', version: 1 });
    const audits = await prisma.searchAuditLog.findMany({
      where: { entityType: 'search_index_metadata' },
      orderBy: { createdAt: 'asc' },
    });
    expect(audits.map((audit) => audit.changeType)).toEqual([
      'index_rebuild_started',
      'index_rebuild_completed',
    ]);
    expect(audits.every((audit) => audit.reason === 'phase nine rebuild audit test')).toBe(true);
  });

  it('returns bounded platform-only index status', async () => {
    await request(server).get('/admin/search/index-status').expect(401);
    const response = await request(server)
      .get('/admin/search/index-status')
      .set('authorization', `Bearer ${platformToken}`)
      .expect(200);
    expect(response.body).toHaveProperty('indexes');
    expect(response.body).toHaveProperty('warnings');
  });
});
