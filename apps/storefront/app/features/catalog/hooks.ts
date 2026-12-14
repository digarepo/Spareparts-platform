import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router';

import { resolveTenantId } from '../../lib/tenant/tenant-context';
import {
  productsQueryOptions,
  productDetailQueryOptions,
  taxonomiesQueryOptions,
  type ProductFilters,
} from './queries';
import { searchResultsQueryOptions, type SearchParams } from './search-queries';

/**
 * Catalog data hooks — validated at the boundary (STOREUI12-003/004).
 *
 * @remarks
 * - **Scope:** catalog feature reads.
 * - **Authority:** query keys/fetchers come from `./queries` so route
 *   loaders prefetch exactly what these hooks consume.
 * - **Invariants:** catalog reads are marketplace-wide under the `public`
 *   actor; a `?tenant=` param narrows listings client-side only.
 */
export function useStorefrontTenant(): string | undefined {
  const location = useLocation();
  return resolveTenantId(location.search);
}

export function useProducts(filters?: ProductFilters) {
  const tenantId = useStorefrontTenant();
  return useQuery(productsQueryOptions(tenantId, filters ?? {}));
}

export function useProduct(productId: string) {
  const tenantId = useStorefrontTenant();
  return useQuery({
    ...productDetailQueryOptions(tenantId, productId),
    enabled: Boolean(productId),
  });
}

export function useTaxonomies() {
  const tenantId = useStorefrontTenant();
  return useQuery(taxonomiesQueryOptions(tenantId));
}

export function useSearchResults(params: SearchParams) {
  const tenantId = useStorefrontTenant();
  return useQuery(searchResultsQueryOptions(tenantId, params));
}
