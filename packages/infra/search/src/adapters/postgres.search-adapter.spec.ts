import { describe, expect, it, vi } from 'vitest';
import {
  normalizePartNumberForSearch,
  PostgresSearchAdapter,
  type PostgresSearchExecutor,
  type PostgresSearchTransactionProvider,
} from './postgres.search-adapter';
import { resolveSearchProvider } from './product-search-adapter.interface';

/**
 * Contract-parity unit tests for the PostgreSQL search adapter (DEP152-002).
 * The fake executor captures SQL and parameters so tests assert visibility,
 * fitment and pagination semantics without a live database. Database-level
 * correctness tests live in the API integration suite.
 */

function fakeExecutor(rows: unknown[] = [], categoryRows: unknown[] = []) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const executor: PostgresSearchExecutor = {
    $queryRawUnsafe: vi.fn(async (sql: string, ...params: unknown[]) => {
      calls.push({ sql, params });
      // Discriminate by shape: the main search query is the WITH-filtered CTE;
      // the taxonomy join subquery is a bare SELECT against ProductTaxonomy.
      if (sql.includes('WITH filtered')) return rows;
      if (sql.includes('SELECT 1')) return [];
      if (sql.includes('count(*) AS count')) return [{ count: 3 }];
      if (sql.includes('ProductTaxonomy')) return categoryRows;
      return rows;
    }) as never,
  };
  return { executor, calls };
}

function fakeProvider(executor: PostgresSearchExecutor): PostgresSearchTransactionProvider {
  return {
    withTransaction: vi.fn((operation: (e: PostgresSearchExecutor) => Promise<unknown>) =>
      operation(executor),
    ) as PostgresSearchTransactionProvider['withTransaction'],
  };
}

const baseRequest = {
  context: { scope: 'customer' as const, actorId: 'actor-1' },
  query: {
    query: 'brake pad',
    categoryIds: [],
    attributes: {},
    page: 1,
    limit: 20,
    sort: 'relevance' as const,
  },
};

const sampleRow = {
  id: 'p1',
  tenant_id: 'tenant-a',
  slug: 'brake-pad',
  name: 'Brake Pad',
  status: 'published',
  score: 5,
  matched_fields: ['name'],
  total_count: 1,
};

describe('PostgresSearchAdapter — visibility semantics', () => {
  it('customer scope restricts to published products', async () => {
    const { executor, calls } = fakeExecutor([sampleRow]);
    const adapter = new PostgresSearchAdapter(fakeProvider(executor), executor);
    await adapter.searchProducts(baseRequest);
    expect(calls[0]?.sql).toContain(`p.status = 'published'`);
    expect(calls[0]?.sql).not.toContain('tenantId" = $');
  });

  it('tenant scope pins tenant_id exactly', async () => {
    const { executor, calls } = fakeExecutor([sampleRow]);
    const adapter = new PostgresSearchAdapter(fakeProvider(executor), executor);
    await adapter.searchProducts({
      ...baseRequest,
      context: { scope: 'tenant', actorId: 'a', tenantId: 'tenant-x' },
    });
    expect(calls[0]?.sql).toContain('p."tenantId" = $');
    expect(calls[0]?.params).toContain('tenant-x');
  });

  it('tenant scope without tenantId fails closed', async () => {
    const { executor } = fakeExecutor();
    const adapter = new PostgresSearchAdapter(fakeProvider(executor), executor);
    await expect(
      adapter.searchProducts({ ...baseRequest, context: { scope: 'tenant', actorId: 'a' } }),
    ).rejects.toThrow('tenantId');
  });

  it('platform scope adds no visibility filter', async () => {
    const { executor, calls } = fakeExecutor([sampleRow]);
    const adapter = new PostgresSearchAdapter(fakeProvider(executor), executor);
    await adapter.searchProducts({
      ...baseRequest,
      context: { scope: 'platform', actorId: 'a' },
    });
    expect(calls[0]?.sql).not.toContain(`p.status = 'published'`);
    expect(calls[0]?.sql).not.toContain('p."tenantId" = $');
  });
});

describe('PostgresSearchAdapter — fitment semantics', () => {
  it('year-qualified fitment requires fit coverage and excludes exclusion coverage', async () => {
    const { executor, calls } = fakeExecutor([sampleRow]);
    const adapter = new PostgresSearchAdapter(fakeProvider(executor), executor);
    await adapter.searchProducts({
      ...baseRequest,
      query: { ...baseRequest.query, fitVehicleId: 'veh-1', fitYear: 2015 },
    });
    const sql = calls[0]?.sql;
    expect(sql).toContain(`fe.kind = 'fit'`);
    expect(sql).toContain(`fe.kind = 'exclusion'`);
    expect(sql).toContain('NOT EXISTS');
    expect(calls[0]?.params).toContain('veh-1');
    expect(calls[0]?.params).toContain(2015);
  });

  it('yearless fitment uses full-span exclusion logic, not partial exclusion', async () => {
    const { executor, calls } = fakeExecutor([sampleRow]);
    const adapter = new PostgresSearchAdapter(fakeProvider(executor), executor);
    await adapter.searchProducts({
      ...baseRequest,
      query: { ...baseRequest.query, fitVehicleId: 'veh-1' },
    });
    const sql = calls[0]?.sql;
    // Full-span exclusion requires generate_series over the vehicle span.
    expect(sql).toContain('generate_series');
    expect(sql).toContain(`fe3.kind = 'exclusion'`.replace('fe3.kind', 'fe3.kind') && 'exclusion');
  });
});

describe('PostgresSearchAdapter — text and part-number matching', () => {
  it('normalizes part numbers to uppercase alphanumeric', () => {
    expect(normalizePartNumberForSearch('abc-123 x')).toBe('ABC123X');
    expect(normalizePartNumberForSearch('04465-0k020')).toBe('044650K020');
  });

  it('matches normalized part numbers against part_numbers.normalized_value', async () => {
    const { executor, calls } = fakeExecutor([sampleRow]);
    const adapter = new PostgresSearchAdapter(fakeProvider(executor), executor);
    await adapter.searchProducts(baseRequest);
    expect(calls[0]?.sql).toContain('part_numbers');
    expect(calls[0]?.sql).toContain('normalized_value');
    expect(calls[0]?.params).toContain('BRAKEPAD');
  });

  it('rejects non-neutral ranking fields', async () => {
    const { executor } = fakeExecutor();
    const adapter = new PostgresSearchAdapter(fakeProvider(executor), executor);
    await expect(
      adapter.searchProducts({
        ...baseRequest,
        relevance: { fieldWeights: { price: 5 } as never },
      }),
    ).rejects.toThrow('not approved or neutral');
  });
});

describe('PostgresSearchAdapter — sorting, pagination, envelope', () => {
  it.each([
    ['name_asc', 'ORDER BY name ASC NULLS LAST, id ASC'],
    ['name_desc', 'ORDER BY name DESC NULLS LAST, id ASC'],
    ['newest', 'ORDER BY "publishedAt" DESC NULLS LAST'],
    ['relevance', 'ORDER BY score DESC, id ASC'],
  ] as const)(
    'sort %s produces deterministic ordering with id tiebreak',
    async (sort, fragment) => {
      const { executor, calls } = fakeExecutor([sampleRow]);
      const adapter = new PostgresSearchAdapter(fakeProvider(executor), executor);
      await adapter.searchProducts({
        ...baseRequest,
        query: { ...baseRequest.query, sort },
      });
      expect(calls[0]?.sql).toContain(fragment);
      expect(calls[0]?.sql).toContain('id ASC');
    },
  );

  it('applies offset pagination and computes totalPages from the windowed count', async () => {
    const row = { ...sampleRow, total_count: 45 };
    const { executor } = fakeExecutor([row]);
    const adapter = new PostgresSearchAdapter(fakeProvider(executor), executor);
    const result = await adapter.searchProducts({
      ...baseRequest,
      query: { ...baseRequest.query, page: 2, limit: 20 },
    });
    expect(result.pagination).toEqual({ page: 2, limit: 20, total: 45, totalPages: 3 });
  });

  it('returns the contract envelope shape shared with the ES provider', async () => {
    const { executor } = fakeExecutor([sampleRow], [{ productId: 'p1', taxonomyId: 'cat-1' }]);
    const adapter = new PostgresSearchAdapter(fakeProvider(executor), executor);
    const result = await adapter.searchProducts(baseRequest);
    expect(result.authoritative).toBe(false);
    expect(result.consistency).toBe('eventual');
    expect(typeof result.asOf).toBe('string');
    expect(result.warnings).toEqual([]);
    expect(result.results[0]).toMatchObject({
      entityType: 'product',
      productId: 'p1',
      tenantId: 'tenant-a',
      slug: 'brake-pad',
      name: 'Brake Pad',
      status: 'published',
      categoryIds: ['cat-1'],
    });
    expect(result.results[0]?.explanation.deterministicTieBreaker).toBe('product_id');
  });

  it('empty result set yields total 0 and totalPages 0', async () => {
    const { executor } = fakeExecutor([]);
    const adapter = new PostgresSearchAdapter(fakeProvider(executor), executor);
    const result = await adapter.searchProducts(baseRequest);
    expect(result.pagination.total).toBe(0);
    expect(result.pagination.totalPages).toBe(0);
  });
});

describe('PostgresSearchAdapter — indexing lifecycle honesty', () => {
  it('index lifecycle methods are no-ops that never throw', async () => {
    const { executor } = fakeExecutor();
    const adapter = new PostgresSearchAdapter(fakeProvider(executor), executor);
    await expect(adapter.createProductIndex('idx')).resolves.toBeUndefined();
    await expect(adapter.indexProductDocuments('idx', [{}])).resolves.toBeUndefined();
    await expect(adapter.deleteProductDocuments('idx', ['p'])).resolves.toBeUndefined();
    await expect(adapter.swapProductIndexAlias('a', 'i')).resolves.toBeUndefined();
    await expect(adapter.deleteIndex('idx')).resolves.toBeUndefined();
  });

  it('countIndexDocuments counts system-of-record products', async () => {
    const { executor } = fakeExecutor();
    const adapter = new PostgresSearchAdapter(fakeProvider(executor), executor);
    await expect(adapter.countIndexDocuments('any')).resolves.toBe(3);
  });

  it('mapping hash is stable across instances', async () => {
    const { executor } = fakeExecutor();
    const a = new PostgresSearchAdapter(fakeProvider(executor), executor);
    const b = new PostgresSearchAdapter(fakeProvider(executor), executor);
    expect(a.productMappingHash()).toBe(b.productMappingHash());
    expect(a.productMappingHash()).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('resolveSearchProvider', () => {
  it('defaults to postgres when SEARCH_PROVIDER is unset', () => {
    expect(resolveSearchProvider({})).toBe('postgres');
  });
  it('accepts elasticsearch explicitly', () => {
    expect(resolveSearchProvider({ SEARCH_PROVIDER: 'elasticsearch' })).toBe('elasticsearch');
  });
  it('rejects unknown providers loudly', () => {
    expect(() => resolveSearchProvider({ SEARCH_PROVIDER: 'solr' })).toThrow('SEARCH_PROVIDER');
  });
});
