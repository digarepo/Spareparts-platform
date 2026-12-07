import { queryOptions } from '@tanstack/react-query';

import { api } from '../../lib/api';
import {
  ProductListViewSchema,
  SearchEnvelopeViewSchema,
  type ProductView,
  type SearchEnvelopeView,
} from '../../lib/contracts';
import { queryKeys } from '../../lib/query';

/**
 * Elasticsearch-backed discovery queries (Domain T, STOREUI12-050/204).
 *
 * @remarks
 * - **Scope:** search results discovery.
 * - **Authority:** search hits are non-authoritative (`authoritative: false`,
 *   `consistency: 'eventual'`). Pricing, imagery, and availability truth come
 *   exclusively from the authoritative catalog batch read that hydrates the
 *   hit identities. Hits the catalog no longer confirms (unpublished or
 *   removed since indexing) are dropped from rendering rather than shown
 *   with fabricated or stale display data.
 * - **Invariants:** a textless relevance search is meaningless, so the
 *   relevance ordering degrades to `newest` when no query text is present;
 *   explicit sorts pass through unchanged.
 */

export type SearchSortParam = 'relevance' | 'name-asc' | 'name-desc' | 'newest';

export interface SearchParams {
  query: string;
  categoryId?: string;
  sort: SearchSortParam;
  /** One-based page index, matching both the URL and the search API. */
  page: number;
  limit: number;
  /**
   * Domain AO restrictive narrowing: when present, discovery returns only
   * products with a declared fit for this vehicle (and the model year when
   * given), minus declared exclusions. The buyer opts in explicitly.
   */
  fitVehicleId?: string;
  fitYear?: number;
}

export interface SearchResultsView {
  envelope: SearchEnvelopeView;
  /** Catalog-confirmed products in search ranking order. */
  products: ProductView[];
}

const PUBLIC_OPTS = { actorKind: 'public' as const };

const SORT_MAP: Record<SearchSortParam, 'relevance' | 'name_asc' | 'name_desc' | 'newest'> = {
  relevance: 'relevance',
  'name-asc': 'name_asc',
  'name-desc': 'name_desc',
  newest: 'newest',
};

/**
 * Resolves the backend ordering for a requested sort. Relevance requires
 * query text to mean anything; without text it degrades to newest rather
 * than sending a combination the search contract rejects.
 */
export function resolveBackendSort(sort: SearchSortParam, query: string): string {
  if (sort === 'relevance' && query.trim().length === 0) return 'newest';
  return SORT_MAP[sort];
}

export function searchResultsQueryOptions(tenantId: string | undefined, params: SearchParams) {
  const cacheKey = {
    q: params.query,
    category: params.categoryId ?? '',
    sort: params.sort,
    page: params.page,
    limit: params.limit,
    fitVehicle: params.fitVehicleId ?? '',
    fitYear: params.fitYear ?? 0,
  };
  return queryOptions({
    queryKey: queryKeys.search(tenantId ?? 'marketplace', cacheKey),
    queryFn: async (): Promise<SearchResultsView> => {
      const searchParams = new URLSearchParams();
      if (params.query.trim()) searchParams.set('query', params.query.trim());
      if (params.categoryId) searchParams.set('categoryIds', params.categoryId);
      if (params.fitVehicleId) {
        searchParams.set('fitVehicleId', params.fitVehicleId);
        if (params.fitYear !== undefined) searchParams.set('fitYear', String(params.fitYear));
      }
      searchParams.set('sort', resolveBackendSort(params.sort, params.query));
      searchParams.set('page', String(params.page));
      searchParams.set('limit', String(params.limit));

      const envelope = await api.get<SearchEnvelopeView>(
        `/search/products?${searchParams.toString()}`,
        PUBLIC_OPTS,
        SearchEnvelopeViewSchema,
      );

      let hits = envelope.results;
      if (tenantId) hits = hits.filter((hit) => hit.tenantId === tenantId);
      if (hits.length === 0) return { envelope, products: [] };

      const ids = hits.map((hit) => hit.productId);
      const hydrationParams = new URLSearchParams();
      hydrationParams.set('ids', ids.join(','));
      hydrationParams.set('limit', String(Math.min(50, ids.length)));
      const list = await api.get(
        `/catalog/products?${hydrationParams.toString()}`,
        PUBLIC_OPTS,
        ProductListViewSchema,
      );

      const byId = new Map(list.products.map((product) => [product.id, product]));
      const products = hits
        .map((hit) => byId.get(hit.productId))
        .filter((product): product is ProductView => Boolean(product));
      return { envelope, products };
    },
  });
}
