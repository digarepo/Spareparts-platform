import type {
  SearchQuery,
  SearchResultEnvelope,
  SearchVisibilityContext,
} from '@spareparts/contracts/search';

export interface SearchExecutionRequest {
  context: SearchVisibilityContext;
  query: SearchQuery;
  relevance?: {
    synonyms?: Array<{ key: string; terms: string[] }>;
    fieldWeights?: Record<string, number | undefined>;
  };
}

export interface SearchIndexingDocument {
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
}

export interface SearchServicePort {
  searchProducts(request: SearchExecutionRequest): Promise<SearchResultEnvelope>;
  indexProductDocuments(indexName: string, documents: SearchIndexingDocument[]): Promise<void>;
  createProductIndex(indexName: string): Promise<void>;
  swapProductIndexAlias(aliasName: string, indexName: string): Promise<void>;
  countIndexDocuments(indexName: string): Promise<number>;
  ping(): Promise<void>;
}
