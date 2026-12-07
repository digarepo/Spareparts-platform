import { describe, expect, it, vi } from 'vitest';
import { ElasticsearchSearchAdapter } from './elasticsearch.search-adapter';
import { validateSearchInfrastructureConfig } from '../es.config';
import {
  PRODUCT_INDEX_DEFINITION,
  stableMappingHashInput,
} from '../indexing/products/products.mappings';
import { assertIndexDocumentWithinBoundaries } from '../indexing/index-boundaries';

const config = validateSearchInfrastructureConfig({
  ELASTICSEARCH_URL: 'http://localhost:9200',
  ELASTICSEARCH_TIMEOUT_MS: '5000',
  ELASTICSEARCH_MAX_RETRIES: '1',
});

const source = {
  entity_type: 'product',
  product_id: '01J9Z7E3X0V1C2B3N4M5A6S7D8',
  tenant_id: 'tenant-a',
  status: 'published',
  slug: 'brake-pad',
  name: 'Brake Pad',
  category_ids: [],
};

function fakeClient(searchResponse?: unknown) {
  return {
    search: vi.fn().mockResolvedValue(
      searchResponse ?? {
        timed_out: false,
        hits: {
          total: { value: 1 },
          hits: [{ _id: source.product_id, _score: 2, _source: source }],
        },
      },
    ),
    bulk: vi.fn().mockResolvedValue({ errors: false, items: [] }),
    count: vi.fn().mockResolvedValue({ count: 1 }),
    ping: vi.fn().mockResolvedValue(true),
    indices: {
      create: vi.fn().mockResolvedValue({ acknowledged: true }),
      exists: vi.fn().mockResolvedValue(false),
      existsAlias: vi.fn().mockResolvedValue(false),
      updateAliases: vi.fn().mockResolvedValue({ acknowledged: true }),
      delete: vi.fn().mockResolvedValue({ acknowledged: true }),
    },
  };
}

const query = {
  query: 'brake',
  categoryIds: [],
  attributes: {},
  page: 1,
  limit: 20,
  sort: 'relevance' as const,
};

describe('ElasticsearchSearchAdapter', () => {
  it('applies customer published-only visibility without aggregations', async () => {
    const client = fakeClient();
    const adapter = new ElasticsearchSearchAdapter(client, config);
    const result = await adapter.searchProducts({
      context: { scope: 'customer', actorId: 'anonymous' },
      query,
    });
    const params = client.search.mock.calls[0]?.[0] as any;
    expect(params.query.bool.filter).toContainEqual({ term: { status: 'published' } });
    expect(params.aggs).toBeUndefined();
    expect(result.consistency).toBe('eventual');
    expect(result.authoritative).toBe(false);
    expect(result.results[0]?.explanation.deterministicTieBreaker).toBe('product_id');
  });

  it('applies exact tenant isolation filters for tenant scope', async () => {
    const client = fakeClient({
      timed_out: false,
      hits: { total: { value: 0 }, hits: [] },
    });
    const adapter = new ElasticsearchSearchAdapter(client, config);
    await adapter.searchProducts({
      context: { scope: 'tenant', actorId: 'actor', tenantId: 'tenant-a' },
      query,
    });
    const params = client.search.mock.calls[0]?.[0] as any;
    expect(params.query.bool.filter).toContainEqual({ term: { tenant_id: 'tenant-a' } });
    expect(params.query.bool.filter).not.toContainEqual({ term: { status: 'published' } });
  });

  it('applies exact fitment narrowing with a model year and subtracts exclusions', async () => {
    const client = fakeClient({ timed_out: false, hits: { total: { value: 0 }, hits: [] } });
    const adapter = new ElasticsearchSearchAdapter(client, config);
    await adapter.searchProducts({
      context: { scope: 'customer', actorId: 'anonymous' },
      query: { ...query, fitVehicleId: 'veh-1', fitYear: 2010 },
    });
    const params = client.search.mock.calls[0]?.[0] as any;
    expect(params.query.bool.filter).toContainEqual({ term: { fitment_fit_keys: 'veh-1:2010' } });
    expect(params.query.bool.must_not).toContainEqual({
      term: { fitment_excluded_keys: 'veh-1:2010' },
    });
  });

  it('applies vehicle-level narrowing without a year using full-span exclusions only', async () => {
    const client = fakeClient({ timed_out: false, hits: { total: { value: 0 }, hits: [] } });
    const adapter = new ElasticsearchSearchAdapter(client, config);
    await adapter.searchProducts({
      context: { scope: 'customer', actorId: 'anonymous' },
      query: { ...query, fitVehicleId: 'veh-1' },
    });
    const params = client.search.mock.calls[0]?.[0] as any;
    expect(params.query.bool.filter).toContainEqual({
      term: { fitment_fit_vehicle_ids: 'veh-1' },
    });
    expect(params.query.bool.must_not).toContainEqual({
      term: { fitment_excluded_full_vehicle_ids: 'veh-1' },
    });
    // Partial exclusions must never hide products from a yearless buyer.
    expect(JSON.stringify(params.query.bool.must_not)).not.toContain('fitment_excluded_keys');
  });

  it('adds no fitment clauses when the buyer has not narrowed by vehicle', async () => {
    const client = fakeClient({ timed_out: false, hits: { total: { value: 0 }, hits: [] } });
    const adapter = new ElasticsearchSearchAdapter(client, config);
    await adapter.searchProducts({
      context: { scope: 'customer', actorId: 'anonymous' },
      query,
    });
    const params = client.search.mock.calls[0]?.[0] as any;
    expect(JSON.stringify(params.query.bool)).not.toContain('fitment');
  });

  it('serializes declared fitment projection fields into indexed documents', async () => {
    const client = fakeClient();
    const adapter = new ElasticsearchSearchAdapter(client, config);
    await adapter.indexProductDocuments('products-test', [
      {
        entityType: 'product',
        productId: 'prod-1',
        tenantId: 'tenant-a',
        slug: 'brake-pad',
        name: 'Brake Pad',
        status: 'published',
        categoryIds: [],
        categoryLabels: [],
        variantSkus: [],
        variantNames: [],
        attributeText: [],
        attributes: {},
        updatedAt: '2026-01-01T00:00:00.000Z',
        indexedAt: '2026-01-02T00:00:00.000Z',
        fitmentFitVehicleIds: ['veh-1'],
        fitmentFitKeys: ['veh-1:2010'],
        fitmentExcludedVehicleIds: [],
        fitmentExcludedKeys: [],
        fitmentExcludedFullVehicleIds: [],
      },
    ]);
    const operations = client.bulk.mock.calls[0]?.[0]?.operations as any[];
    const body = operations?.[1];
    expect(body.fitment_fit_vehicle_ids).toEqual(['veh-1']);
    expect(body.fitment_fit_keys).toEqual(['veh-1:2010']);
    expect(body.fitment_excluded_full_vehicle_ids).toEqual([]);
  });

  it('uses deterministic sort tie-breakers and bounded pagination', async () => {
    const client = fakeClient({ timed_out: false, hits: { total: { value: 0 }, hits: [] } });
    const adapter = new ElasticsearchSearchAdapter(client, config);
    await adapter.searchProducts({
      context: { scope: 'platform', actorId: 'platform-actor' },
      query: { ...query, page: 2, limit: 10, sort: 'name_desc' },
    });
    const params = client.search.mock.calls[0]?.[0] as any;
    expect(params.from).toBe(10);
    expect(params.size).toBe(10);
    expect(params.sort).toContainEqual({ product_id: 'asc' });
  });

  it('indexes documents idempotently by product id and rejects bulk failure', async () => {
    const client = fakeClient();
    client.bulk.mockResolvedValue({ errors: true, items: [{ index: { error: { type: 'x' } } }] });
    const adapter = new ElasticsearchSearchAdapter(client, config);
    await expect(
      adapter.indexProductDocuments('products-v1', [
        {
          entityType: 'product',
          productId: source.product_id,
          tenantId: 'tenant-a',
          slug: 'brake-pad',
          name: 'Brake Pad',
          status: 'published',
          categoryIds: [],
          categoryLabels: [],
          variantSkus: [],
          variantNames: [],
          attributeText: [],
          attributes: {},
          updatedAt: new Date().toISOString(),
          indexedAt: new Date().toISOString(),
        },
      ]),
    ).rejects.toThrow('bulk indexing failed');
    const bulk = client.bulk.mock.calls[0]?.[0] as any;
    expect(bulk.operations[0].index._id).toBe(source.product_id);
  });

  it('fails closed for non-neutral or unbounded adapter ranking weights', async () => {
    const client = fakeClient();
    const adapter = new ElasticsearchSearchAdapter(client, config);
    await expect(
      adapter.searchProducts({
        context: { scope: 'customer', actorId: 'anonymous' },
        query,
        relevance: { fieldWeights: { pricing: 10 } },
      }),
    ).rejects.toThrow('not approved');
    expect(client.search).not.toHaveBeenCalled();
  });

  it('rejects forbidden non-indexable data', () => {
    expect(() => assertIndexDocumentWithinBoundaries({ name: 'x', inventoryQuantity: 4 })).toThrow(
      'Forbidden',
    );
  });

  it('versions deterministic mapping configuration', () => {
    expect(stableMappingHashInput()).toBe(stableMappingHashInput());
    expect(PRODUCT_INDEX_DEFINITION.mappings.dynamic).toBe(false);
  });
});
