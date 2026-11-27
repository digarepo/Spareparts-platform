import { afterAll, describe, expect, it } from 'vitest';
import { ElasticsearchSearchAdapter } from './elasticsearch.search-adapter';
import { createElasticsearchClient } from '../es.client';
import { validateSearchInfrastructureConfig } from '../es.config';

const runIntegration = process.env.SEARCH_ELASTICSEARCH_INTEGRATION === 'true';
const describeIntegration = runIntegration ? describe : describe.skip;
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const alias = `search-test-${suffix}`;
const indexName = `${alias}-v1`;
const config = validateSearchInfrastructureConfig({
  ELASTICSEARCH_URL: process.env.TEST_ELASTICSEARCH_URL ?? 'http://localhost:9200',
  ELASTICSEARCH_TIMEOUT_MS: '5000',
  ELASTICSEARCH_MAX_RETRIES: '0',
  ELASTICSEARCH_PRODUCT_ALIAS: alias,
});
const client = createElasticsearchClient(config);
const adapter = new ElasticsearchSearchAdapter(client, config);

const tenantA = 'tenant-a';
const tenantB = 'tenant-b';
const publishedId = '01J9Z7E3X0V1C2B3N4M5A6S7D8';
const draftId = '01J9Z7E3X0V1C2B3N4M5A6S7D9';

function document(input: {
  productId: string;
  tenantId: string;
  status: 'draft' | 'published' | 'inactive';
  name: string;
}) {
  return {
    entityType: 'product' as const,
    productId: input.productId,
    tenantId: input.tenantId,
    slug: input.name.toLowerCase().replace(/\s+/g, '-'),
    name: input.name,
    status: input.status,
    categoryIds: [],
    categoryLabels: ['Braking'],
    variantSkus: [`SKU-${input.productId.slice(-4)}`],
    variantNames: ['Standard'],
    attributeText: ['ceramic'],
    attributes: { material: ['ceramic'] },
    updatedAt: new Date().toISOString(),
    indexedAt: new Date().toISOString(),
  };
}

describeIntegration('Elasticsearch search adapter integration', () => {
  afterAll(async () => {
    await client.indices
      .delete({ index: indexName, ignore_unavailable: true })
      .catch(() => undefined);
  });

  it('indexes and searches through deterministic mappings with visibility isolation', async () => {
    await adapter.createProductIndex(indexName);
    await adapter.indexProductDocuments(indexName, [
      document({
        productId: publishedId,
        tenantId: tenantA,
        status: 'published',
        name: 'Ceramic Brake Pad',
      }),
      document({
        productId: draftId,
        tenantId: tenantA,
        status: 'draft',
        name: 'Draft Brake Pad',
      }),
    ]);
    await adapter.swapProductIndexAlias(alias, indexName);

    const customer = await adapter.searchProducts({
      context: { scope: 'customer', actorId: 'anonymous' },
      query: {
        query: 'brake',
        categoryIds: [],
        attributes: { material: ['ceramic'] },
        page: 1,
        limit: 10,
        sort: 'relevance',
      },
    });
    expect(customer.results.map((result) => result.productId)).toEqual([publishedId]);

    const tenant = await adapter.searchProducts({
      context: { scope: 'tenant', actorId: 'tenant-actor', tenantId: tenantA },
      query: {
        query: 'brake',
        categoryIds: [],
        attributes: {},
        page: 1,
        limit: 10,
        sort: 'relevance',
      },
    });
    expect(new Set(tenant.results.map((result) => result.productId))).toEqual(
      new Set([publishedId, draftId]),
    );

    const otherTenant = await adapter.searchProducts({
      context: { scope: 'tenant', actorId: 'tenant-actor', tenantId: tenantB },
      query: {
        query: 'brake',
        categoryIds: [],
        attributes: {},
        page: 1,
        limit: 10,
        sort: 'relevance',
      },
    });
    expect(otherTenant.results).toEqual([]);
  });
});
