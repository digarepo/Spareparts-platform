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
  /**
   * Declared fitment projection (Domain AO). Only explicit positive and
   * exclusion edges are projected; nothing is inferred. Keys expand each
   * covered year as `vehicleId:year` so buyer evaluation with a model year
   * stays exact inside discovery filtering. Open-ended vehicle spans expand
   * through a bounded horizon rather than the year-2100 sentinel.
   */
  fitmentFitVehicleIds?: string[];
  fitmentFitKeys?: string[];
  fitmentExcludedVehicleIds?: string[];
  fitmentExcludedKeys?: string[];
  /**
   * Vehicles whose exclusion edges cover every expandable year of the
   * vehicle span. Only full-coverage exclusions subtract products when the
   * buyer has not specified a model year; partial exclusions must not hide
   * a product that still fits other years of the same vehicle.
   */
  fitmentExcludedFullVehicleIds?: string[];
}

export interface SearchServicePort {
  searchProducts(request: SearchExecutionRequest): Promise<SearchResultEnvelope>;
  indexProductDocuments(indexName: string, documents: SearchIndexingDocument[]): Promise<void>;
  createProductIndex(indexName: string): Promise<void>;
  swapProductIndexAlias(aliasName: string, indexName: string): Promise<void>;
  countIndexDocuments(indexName: string): Promise<number>;
  ping(): Promise<void>;
}
