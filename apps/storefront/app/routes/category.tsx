import { dehydrate, HydrationBoundary } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import type { Route } from './+types/category';

import { createStorefrontQueryClient, queryKeys } from '../lib/query';
import { resolveTenantId } from '../lib/tenant/tenant-context';
import {
  productsQueryOptions,
  taxonomiesQueryOptions,
  toCatalogApiPage,
} from '../features/catalog/queries';
import type { TaxonomyListView } from '../lib/contracts';
import { CategoryPage } from '../features/catalog/pages/category-page';
import { NotFoundState } from '../shared/components/not-found-state';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';
import { canonicalQueryString, canonicalStorefrontUrl, storefrontMetadata } from '../lib/seo';

const PAGE_SIZE = 24;

export function meta({ params, data }: Route.MetaArgs) {
  return storefrontMetadata({
    title: data?.categoryLabel ?? 'Browse parts by category',
    description: 'Browse published automotive parts by category across marketplace sellers.',
    canonicalUrl:
      data?.canonicalUrl ??
      canonicalStorefrontUrl(`/categories/${encodeURIComponent(params.categorySlug ?? '')}`),
  });
}

/**
 * SSR prefetch (STOREUI12-004/060): mirrors the filters the page derives
 * from the URL so the dehydrated queries hydrate without a refetch.
 */
export async function loader({ params, request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const tenantId = resolveTenantId(url.search);
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const client = createStorefrontQueryClient();
  await Promise.all([
    client.prefetchQuery(
      productsQueryOptions(tenantId, {
        status: 'published',
        taxonomyId: params.categorySlug,
        page: toCatalogApiPage(page),
        limit: PAGE_SIZE,
      }),
    ),
    client.prefetchQuery(taxonomiesQueryOptions(tenantId)),
  ]);
  const taxonomies = client.getQueryData<TaxonomyListView>(
    queryKeys.taxonomies(tenantId ?? 'marketplace'),
  );
  const categoryLabel = taxonomies?.taxonomies.find(
    (taxonomy) => taxonomy.id === params.categorySlug,
  )?.label;
  const dehydratedState = dehydrate(client);
  const canonicalPath = `/categories/${encodeURIComponent(params.categorySlug)}${canonicalQueryString(
    [['page', page > 1 ? page : undefined]],
  )}`;
  return {
    dehydratedState,
    canonicalUrl: canonicalStorefrontUrl(canonicalPath, request.url),
    categoryLabel: categoryLabel ?? null,
  };
}

export default function Category({ params, loaderData }: Route.ComponentProps) {
  const [searchParams] = useSearchParams();
  if (!params.categorySlug) {
    return <NotFoundState title="Category not found" />;
  }
  return (
    <HydrationBoundary state={loaderData?.dehydratedState}>
      <CategoryPage
        taxonomyId={params.categorySlug}
        page={Math.max(1, Number(searchParams.get('page')) || 1)}
      />
    </HydrationBoundary>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
