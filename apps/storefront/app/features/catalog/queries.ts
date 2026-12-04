import { queryOptions } from '@tanstack/react-query';

import { api } from '../../lib/api';
import {
  ProductListViewSchema,
  ProductViewSchema,
  TaxonomyListViewSchema,
  VariantListViewSchema,
  type ProductDetailView,
  type ProductListView,
  type TaxonomyListView,
  type VariantListView,
} from '../../lib/contracts';
import { queryKeys } from '../../lib/query';

/**
 * Shared catalog query definitions (STOREUI12-004).
 *
 * @remarks
 * - **Scope:** catalog feature reads.
 * - **Authority:** single source for query keys and fetchers — route
 *   loaders prefetch the same options the client hooks use, so dehydrated
 *   state hydrates without a duplicate fetch.
 * - **Invariants:** catalog reads always use the `public` actor; a
 *   `?tenant=` filter narrows the listing client-side and never becomes a
 *   tenant-actor request.
 */
export interface ProductFilters {
  status?: string;
  taxonomyId?: string;
  search?: string;
  page?: number;
  limit?: number;
}

const PUBLIC_OPTS = { actorKind: 'public' as const };

/**
 * Converts the storefront's one-based URL page to the public catalog API's
 * zero-based page index.
 */
export function toCatalogApiPage(page: number): number {
  return Math.max(0, Math.floor(page) - 1);
}

export function productsQueryOptions(tenantId: string | undefined, filters: ProductFilters = {}) {
  return queryOptions({
    queryKey: queryKeys.products(tenantId ?? 'marketplace', filters),
    queryFn: async (): Promise<ProductListView> => {
      const params = new URLSearchParams();
      if (filters.status) params.set('status', filters.status);
      if (filters.taxonomyId) params.set('taxonomyId', filters.taxonomyId);
      if (filters.search) params.set('search', filters.search);
      if (filters.page !== undefined) params.set('page', String(filters.page));
      if (filters.limit !== undefined) params.set('limit', String(filters.limit));
      const qs = params.toString();
      const list = await api.get<ProductListView>(
        `/catalog/products${qs ? `?${qs}` : ''}`,
        PUBLIC_OPTS,
        ProductListViewSchema,
      );
      if (tenantId) {
        return {
          products: list.products.filter((p) => p.tenantId === tenantId),
        };
      }
      return list;
    },
  });
}

export function productDetailQueryOptions(tenantId: string | undefined, productId: string) {
  return queryOptions({
    queryKey: queryKeys.product(tenantId ?? 'marketplace', productId),
    enabled: Boolean(productId),
    queryFn: async (): Promise<ProductDetailView> => {
      const [product, variants] = await Promise.all([
        api.get(`/catalog/products/${productId}`, PUBLIC_OPTS, ProductViewSchema),
        api.get<VariantListView>(
          `/catalog/products/${productId}/variants`,
          PUBLIC_OPTS,
          VariantListViewSchema,
        ),
      ]);
      return { product, variants: variants.data };
    },
  });
}

export function taxonomiesQueryOptions(tenantId: string | undefined) {
  return queryOptions({
    queryKey: queryKeys.taxonomies(tenantId ?? 'marketplace'),
    queryFn: () =>
      api.get<TaxonomyListView>('/catalog/taxonomies', PUBLIC_OPTS, TaxonomyListViewSchema),
  });
}
