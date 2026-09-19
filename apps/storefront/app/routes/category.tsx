import { HydrationBoundary } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import type { Route } from './+types/category';

import { prefetchForRoute } from '../lib/query';
import { resolveTenantId } from '../lib/tenant/tenant-context';
import {
  productsQueryOptions,
  taxonomiesQueryOptions,
} from '../features/catalog/queries';
import { CategoryPage } from '../features/catalog/pages/category-page';
import { NotFoundState } from '../shared/components/not-found-state';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

const PAGE_SIZE = 24;

export function meta({ params }: Route.MetaArgs) {
  return [
    { title: 'Category — Spareparts' },
    {
      tagName: 'link',
      rel: 'canonical',
      href: `/categories/${params.categorySlug}`,
    },
  ];
}

/**
 * SSR prefetch (STOREUI12-004/060): mirrors the filters the page derives
 * from the URL so the dehydrated queries hydrate without a refetch.
 */
export async function loader({ params, request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const tenantId = resolveTenantId(url.search);
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const dehydratedState = await prefetchForRoute([
    productsQueryOptions(tenantId, {
      status: 'published',
      taxonomyId: params.categorySlug,
      page,
      limit: PAGE_SIZE,
    }),
    taxonomiesQueryOptions(tenantId),
  ]);
  return { dehydratedState };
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
