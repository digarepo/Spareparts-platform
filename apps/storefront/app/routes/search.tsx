import { HydrationBoundary } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import type { Route } from './+types/search';

import { prefetchForRoute } from '../lib/query';
import { resolveTenantId } from '../lib/tenant/tenant-context';
import {
  productsQueryOptions,
  taxonomiesQueryOptions,
} from '../features/catalog/queries';
import { SearchPage } from '../features/catalog/pages/search-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

const PAGE_SIZE = 24;

export function meta({}: Route.MetaArgs) {
  return [{ title: 'Search — Spareparts' }];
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
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const dehydratedState = await prefetchForRoute([
    productsQueryOptions(tenantId, {
      status: 'published',
      search: q || undefined,
      taxonomyId: category,
      page,
      limit: PAGE_SIZE,
    }),
    taxonomiesQueryOptions(tenantId),
  ]);
  return { dehydratedState };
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
