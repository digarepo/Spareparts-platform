/**
 * Shared search-provider contract (DEP152-001).
 *
 * @remarks Both the Elasticsearch and PostgreSQL adapters implement this
 * surface. Provider selection is deployment configuration, never a
 * behavioral fork: request/response shapes, visibility semantics, fitment
 * filtering and pagination are contract-identical across providers.
 */
export interface SearchExecutionContext {
  scope: 'customer' | 'tenant' | 'platform';
  actorId: string;
  tenantId?: string;
}

export interface SearchExecutionQuery {
  query: string;
  categoryIds: string[];
  attributes: Record<string, string[]>;
  fitVehicleId?: string;
  fitYear?: number;
  page: number;
  limit: number;
  sort: 'relevance' | 'name_asc' | 'name_desc' | 'newest';
}

export interface SearchExecutionRelevance {
  synonyms?: Array<{ key: string; terms: string[] }>;
  fieldWeights?: Record<string, number | undefined>;
}

export interface ProductSearchExecutionRequest {
  context: SearchExecutionContext;
  query: SearchExecutionQuery;
  relevance?: SearchExecutionRelevance;
}

export interface ProductSearchResult {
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

export interface ProductSearchResultEnvelope {
  authoritative: false;
  consistency: 'eventual';
  asOf: string;
  warnings: string[];
  results: ProductSearchResult[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export interface ProductSearchAdapter {
  ping(): Promise<void>;
  searchProducts(request: ProductSearchExecutionRequest): Promise<ProductSearchResultEnvelope>;
  createProductIndex(indexName: string): Promise<void>;
  indexProductDocuments(indexName: string, documents: unknown[]): Promise<void>;
  deleteProductDocuments(indexName: string, productIds: string[]): Promise<void>;
  swapProductIndexAlias(aliasName: string, indexName: string): Promise<void>;
  deleteIndex(indexName: string): Promise<void>;
  countIndexDocuments(indexName: string): Promise<number>;
  productMappingHash(): string;
}

/**
 * Resolves the active search provider from deployment configuration.
 * Defaults to postgres so a lean deployment never requires Elasticsearch.
 */
export function resolveSearchProvider(env: NodeJS.ProcessEnv): 'postgres' | 'elasticsearch' {
  const value = (env.SEARCH_PROVIDER ?? 'postgres').trim().toLowerCase();
  if (value === 'postgres' || value === 'elasticsearch') return value;
  throw new Error(`SEARCH_PROVIDER must be "postgres" or "elasticsearch", got "${value}"`);
}
