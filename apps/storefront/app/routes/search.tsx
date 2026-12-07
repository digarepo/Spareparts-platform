import { HydrationBoundary } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import type { Route } from './+types/search';

import { prefetchForRoute } from '../lib/query';
import { resolveTenantId } from '../lib/tenant/tenant-context';
import { productsQueryOptions, taxonomiesQueryOptions } from '../features/catalog/queries';
import {
  searchResultsQueryOptions,
  type SearchSortParam,
} from '../features/catalog/search-queries';
import { SearchPage } from '../features/catalog/pages/search-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';
import { canonicalQueryString, canonicalStorefrontUrl, storefrontMetadata } from '../lib/seo';

const PAGE_SIZE = 24;

export function meta({ data }: Route.MetaArgs) {
  const query = data?.query ?? '';
  const title = query ? `Search results for ${query.slice(0, 80)}` : 'Search parts';
  return storefrontMetadata({
    title,
    description: query
      ? `Search results for ${query} across published automotive parts.`
      : 'Search published automotive parts across marketplace sellers.',
    canonicalUrl: data?.canonicalUrl ?? canonicalStorefrontUrl('/search'),
    noIndex: true,
  });
}

/**
 * SSR prefetch (STOREUI12-004/050): mirrors the filters the page derives
 * from the URL so the dehydrated queries hydrate without a refetch.
 */
export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const tenantId = resolveTenantId(url.search);
  const q = url.searchParams.get('q') ?? '';
  const category = url.searchParams.get('category') ?? undefined;
  const sort = (url.searchParams.get('sort') as SearchSortParam) ?? 'relevance';
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const dehydratedState = await prefetchForRoute([
    searchResultsQueryOptions(tenantId, {
      query: q,
      categoryId: category,
      sort,
      page,
      limit: PAGE_SIZE,
    }),
    taxonomiesQueryOptions(tenantId),
    // Empty-state helpful alternatives: category siblings when a filter is
    // active, newest published parts otherwise. Independent of the search
    // backend, so it dehydrates even when search is degraded.
    productsQueryOptions(tenantId, {
      status: 'published',
      taxonomyId: category,
      page: 0,
      limit: 5,
    }),
  ]);
  const canonicalPath = `/search${canonicalQueryString([
    ['q', q],
    ['category', category],
    ['sort', sort !== 'relevance' ? sort : undefined],
    ['page', page > 1 ? page : undefined],
  ])}`;
  return {
    dehydratedState,
    canonicalUrl: canonicalStorefrontUrl(canonicalPath, request.url),
    query: q,
  };
}

export default function Search({ loaderData }: Route.ComponentProps) {
  const [params] = useSearchParams();
  return (
    <HydrationBoundary state={loaderData?.dehydratedState}>
      <SearchPage query={params.get('q') ?? ''} />
    </HydrationBoundary>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
