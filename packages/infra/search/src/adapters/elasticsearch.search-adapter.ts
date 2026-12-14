import { createHash } from 'node:crypto';
interface SearchExecutionRequest {
  context: {
    scope: 'customer' | 'tenant' | 'platform';
    actorId: string;
    tenantId?: string;
  };
  query: {
    query: string;
    categoryIds: string[];
    attributes: Record<string, string[]>;
    fitVehicleId?: string;
    fitYear?: number;
    page: number;
    limit: number;
    sort: 'relevance' | 'name_asc' | 'name_desc' | 'newest';
  };
  relevance?: {
    synonyms?: Array<{ key: string; terms: string[] }>;
    fieldWeights?: Record<string, number | undefined>;
  };
}

interface SearchProductResultShape {
  entityType: 'product';
  productId: string;
  tenantId: string;
  slug: string;
  name: string;
  status: 'draft' | 'published' | 'inactive';
  categoryIds: string[];
  score?: number;
  explanation: {
    matchedFields: Array<'name' | 'description' | 'sku' | 'category' | 'attributes'>;
    rankingFactors: Array<'text_match' | 'explicit_filters' | 'locale_analysis'>;
    deterministicTieBreaker: 'product_id';
  };
}

interface SearchResultEnvelopeShape {
  authoritative: false;
  consistency: 'eventual';
  asOf: string;
  warnings: string[];
  results: SearchProductResultShape[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

interface SearchIndexingDocument {
  entityType: 'product';
  productId: string;
  tenantId: string;
  slug: string;
  name: string;
  status: 'draft' | 'published' | 'inactive';
  description?: string | null;
  categoryIds: string[];
  categoryLabels: string[];
  variantSkus: string[];
  variantNames: string[];
  attributeText: string[];
  attributes: Record<string, string[]>;
  publishedAt?: string | null;
  updatedAt: string;
  indexedAt: string;
  fitmentFitVehicleIds?: string[];
  fitmentFitKeys?: string[];
  fitmentExcludedVehicleIds?: string[];
  fitmentExcludedKeys?: string[];
  fitmentExcludedFullVehicleIds?: string[];
}
import type { ElasticsearchClientLike } from '../es.client';
import type { SearchInfrastructureConfig } from '../es.config';
import {
  assertIndexDocumentWithinBoundaries,
  assertIndexableEntityType,
} from '../indexing/index-boundaries';
import {
  PRODUCT_INDEX_DEFINITION,
  stableMappingHashInput,
} from '../indexing/products/products.mappings';
import { visibilityFiltersForContext } from '../tenancy/search-tenancy.strategy';

const NEUTRAL_RANKABLE_FIELDS = new Set(['name', 'description', 'sku', 'category', 'attributes']);

const DEFAULT_FIELD_WEIGHTS: Record<string, number> = {
  name: 4,
  sku: 3,
  category: 2,
  description: 1,
  attributes: 1,
};

export class ElasticsearchSearchAdapter {
  constructor(
    private readonly client: ElasticsearchClientLike,
    private readonly config: SearchInfrastructureConfig,
  ) {}

  async ping(): Promise<void> {
    await this.client.ping();
  }

  async searchProducts(request: SearchExecutionRequest): Promise<SearchResultEnvelopeShape> {
    const query = this.buildProductQuery(request);
    const response = (await this.client.search({
      index: this.config.productAlias,
      size: request.query.limit,
      from: (request.query.page - 1) * request.query.limit,
      track_total_hits: true,
      query,
      sort: this.buildSort(request.query.sort),
      aggs: undefined,
    } as never)) as any;

    const hits = response?.hits?.hits ?? [];
    const totalValue = response?.hits?.total;
    const total =
      typeof totalValue === 'number'
        ? totalValue
        : Number.isInteger(totalValue?.value)
          ? totalValue.value
          : 0;
    const warnings = response?.timed_out ? ['search_degraded_timeout'] : [];

    return {
      authoritative: false,
      consistency: 'eventual',
      asOf: new Date().toISOString(),
      warnings,
      results: hits.map((hit: any) => this.mapHit(hit)),
      pagination: {
        page: request.query.page,
        limit: request.query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / request.query.limit),
      },
    };
  }

  async createProductIndex(indexName: string): Promise<void> {
    await this.client.indices.create({
      index: indexName,
      ...PRODUCT_INDEX_DEFINITION,
    } as never);
  }

  async indexProductDocuments(
    indexName: string,
    documents: SearchIndexingDocument[],
  ): Promise<void> {
    if (documents.length === 0) return;
    const operations = documents.flatMap((document) => {
      assertIndexableEntityType(document.entityType);
      assertIndexDocumentWithinBoundaries(document);
      return [
        { index: { _index: indexName, _id: document.productId } },
        this.toIndexedDocument(document),
      ];
    });
    const response = (await this.client.bulk({ operations, refresh: true } as never)) as any;
    if (response?.errors) {
      const first = response.items?.find((item: any) => item?.index?.error)?.index?.error;
      throw new Error(`Search bulk indexing failed: ${first?.type ?? 'unknown_error'}`);
    }
  }

  /**
   * Removes product documents from an index. Missing documents are
   * tolerated (a document that was never indexed is already gone), while
   * other bulk failures still surface — same honesty boundary as upserts.
   */
  async deleteProductDocuments(indexName: string, productIds: string[]): Promise<void> {
    if (productIds.length === 0) return;
    const operations = productIds.map((productId) => ({
      delete: { _index: indexName, _id: productId },
    }));
    const response = (await this.client.bulk({ operations, refresh: true } as never)) as any;
    if (response?.errors) {
      const first = response.items
        ?.map((item: any) => item?.delete?.error)
        .find((error: any) => error && error.status !== 404);
      if (first) {
        throw new Error(`Search bulk delete failed: ${first?.type ?? 'unknown_error'}`);
      }
    }
  }

  async swapProductIndexAlias(aliasName: string, indexName: string): Promise<void> {
    const existing = (await this.client.indices
      .existsAlias({ name: aliasName } as never)
      .catch(() => false)) as boolean;
    const actions: Array<Record<string, unknown>> = [];
    if (existing) {
      actions.push({ remove: { index: `${aliasName}-v*`, alias: aliasName } });
    }
    actions.push({ add: { index: indexName, alias: aliasName } });
    await this.client.indices.updateAliases({ actions } as never);
  }

  /**
   * Drops a physical index. Missing indices are tolerated so the governed
   * cleanup stays retryable when a previous attempt partially completed.
   */
  async deleteIndex(indexName: string): Promise<void> {
    const exists = (await this.client.indices
      .exists({ index: indexName } as never)
      .catch(() => false)) as boolean;
    if (!exists) return;
    await this.client.indices.delete({ index: indexName } as never);
  }

  async countIndexDocuments(indexName: string): Promise<number> {
    const response = (await this.client.count({ index: indexName } as never)) as any;
    return Number(response?.count ?? 0);
  }

  productMappingHash(): string {
    return createHash('sha256').update(stableMappingHashInput()).digest('hex');
  }

  private buildProductQuery(request: SearchExecutionRequest): Record<string, unknown> {
    const filters = visibilityFiltersForContext(request.context);
    for (const categoryId of request.query.categoryIds) {
      filters.push({ term: { category_ids: categoryId } });
    }
    for (const [key, values] of Object.entries(request.query.attributes)) {
      filters.push({
        bool: {
          should: values.map((value) => ({ term: { [`attributes.${key}`]: value } })),
          minimum_should_match: 1,
        },
      });
    }

    // Domain AO restrictive fitment filtering. A positive declaration must
    // cover the buyer's vehicle (and model year when given) exactly, and
    // exclusion edges subtract coverage: with a year the exact key must not
    // be excluded, while a yearless buyer is only protected from products
    // whose exclusions cover the vehicle's entire span. Partial exclusions
    // never hide a product from a yearless buyer because it still fits
    // other years. This filter is restrictive discovery narrowing that the
    // buyer explicitly requested; absence of fitment data is never treated
    // as incompatibility anywhere else in the system.
    const mustNot: Array<Record<string, unknown>> = [];
    if (request.query.fitVehicleId) {
      const vehicleId = request.query.fitVehicleId;
      if (request.query.fitYear !== undefined) {
        const key = `${vehicleId}:${request.query.fitYear}`;
        filters.push({ term: { fitment_fit_keys: key } });
        mustNot.push({ term: { fitment_excluded_keys: key } });
      } else {
        filters.push({ term: { fitment_fit_vehicle_ids: vehicleId } });
        mustNot.push({ term: { fitment_excluded_full_vehicle_ids: vehicleId } });
      }
    }

    const textQueries = this.buildTextQueries(request);
    return {
      bool: {
        must: textQueries.length
          ? [{ bool: { should: textQueries, minimum_should_match: 1 } }]
          : [],
        filter: filters,
        ...(mustNot.length > 0 ? { must_not: mustNot } : {}),
      },
    };
  }

  private buildTextQueries(request: SearchExecutionRequest): Array<Record<string, unknown>> {
    const query = request.query.query.trim();
    if (!query) return [{ match_all: {} }];
    for (const [field, weight] of Object.entries(request.relevance?.fieldWeights ?? {})) {
      if (!NEUTRAL_RANKABLE_FIELDS.has(field)) {
        throw new Error(`Ranking field is not approved or neutral: ${field}`);
      }
      if (weight !== undefined && (!Number.isFinite(weight) || weight < 0 || weight > 10)) {
        throw new Error(`Ranking weight for ${field} must be between 0 and 10`);
      }
    }
    const fields = weightedFields({
      ...DEFAULT_FIELD_WEIGHTS,
      ...(request.relevance?.fieldWeights ?? {}),
    });
    const phrases = new Set([query]);
    for (const synonym of request.relevance?.synonyms ?? []) {
      const normalizedTerms = synonym.terms.map((term) => term.toLowerCase());
      if (normalizedTerms.some((term) => query.toLowerCase().includes(term))) {
        for (const term of synonym.terms) phrases.add(term);
        phrases.add(synonym.terms.join(' '));
      }
    }
    return [...phrases].flatMap((phrase, index) => [
      {
        multi_match: {
          query: phrase,
          type: 'best_fields',
          fields,
          fuzziness: 0,
          boost: index === 0 ? 2 : 1,
        },
      },
      {
        multi_match: {
          query: phrase,
          type: 'phrase',
          fields,
          boost: index === 0 ? 1.5 : 0.75,
        },
      },
    ]);
  }

  private buildSort(sort: string): Array<Record<string, unknown> | string> {
    if (sort === 'name_asc') {
      return [{ 'name.keyword': { order: 'asc', missing: '_last' } }, { product_id: 'asc' }];
    }
    if (sort === 'name_desc') {
      return [{ 'name.keyword': { order: 'desc', missing: '_last' } }, { product_id: 'asc' }];
    }
    if (sort === 'newest') {
      return [
        { published_at: { order: 'desc', missing: '_last' } },
        { updated_at: { order: 'desc' } },
        { product_id: 'asc' },
      ];
    }
    return ['_score', { product_id: 'asc' }];
  }

  private mapHit(hit: any): SearchProductResultShape {
    const source = hit?._source ?? {};
    return {
      entityType: 'product' as const,
      productId: String(source.product_id ?? hit?._id ?? ''),
      tenantId: String(source.tenant_id ?? ''),
      slug: String(source.slug ?? ''),
      name: String(source.name ?? ''),
      status: source.status,
      categoryIds: Array.isArray(source.category_ids) ? source.category_ids : [],
      score: typeof hit?._score === 'number' ? hit._score : undefined,
      explanation: {
        matchedFields: ['name', 'description', 'sku', 'category', 'attributes'],
        rankingFactors: ['text_match', 'explicit_filters', 'locale_analysis'],
        deterministicTieBreaker: 'product_id' as const,
      },
    };
  }

  private toIndexedDocument(document: SearchIndexingDocument): Record<string, unknown> {
    return {
      entity_type: document.entityType,
      product_id: document.productId,
      tenant_id: document.tenantId,
      status: document.status,
      slug: document.slug,
      name: document.name,
      description: document.description ?? undefined,
      category_ids: document.categoryIds,
      category_labels: document.categoryLabels,
      variant_skus: document.variantSkus,
      variant_names: document.variantNames,
      attribute_text: document.attributeText,
      attributes: document.attributes,
      published_at: document.publishedAt ?? undefined,
      updated_at: document.updatedAt,
      indexed_at: document.indexedAt,
      fitment_fit_vehicle_ids: document.fitmentFitVehicleIds ?? [],
      fitment_fit_keys: document.fitmentFitKeys ?? [],
      fitment_excluded_vehicle_ids: document.fitmentExcludedVehicleIds ?? [],
      fitment_excluded_keys: document.fitmentExcludedKeys ?? [],
      fitment_excluded_full_vehicle_ids: document.fitmentExcludedFullVehicleIds ?? [],
    };
  }
}

function weightedFields(weights: Record<string, number | undefined>): string[] {
  const names: Record<string, string[]> = {
    name: ['name'],
    description: ['description'],
    sku: ['variant_skus'],
    category: ['category_labels'],
    attributes: ['attribute_text'],
  };
  return Object.entries(weights)
    .filter(([, weight]) => typeof weight === 'number' && weight > 0)
    .flatMap(([field, weight]) => (names[field] ?? []).map((name) => `${name}^${weight}`));
}
