import { HydrationBoundary } from '@tanstack/react-query';
import type { Route } from './+types/home';

import { prefetchForRoute } from '../lib/query';
import { resolveTenantId } from '../lib/tenant/tenant-context';
import {
  productsQueryOptions,
  taxonomiesQueryOptions,
} from '../features/catalog/queries';
import { HomePage } from '../features/catalog/pages/home-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta({}: Route.MetaArgs) {
  return [
    { title: 'Spareparts — Find the right part' },
    {
      name: 'description',
      content:
        'Genuine and aftermarket automotive parts from verified sellers.',
    },
    { property: 'og:title', content: 'Spareparts' },
    {
      property: 'og:description',
      content: 'Automotive parts marketplace.',
    },
    { tagName: 'link', rel: 'canonical', href: '/' },
  ];
}

/**
 * SSR prefetch (STOREUI12-004/040): the same query options the client
 * hooks use, dehydrated into the document so the first render already
 * contains the product grid.
 */
export async function loader({ request }: Route.LoaderArgs) {
  const tenantId = resolveTenantId(new URL(request.url).search);
  const dehydratedState = await prefetchForRoute([
    productsQueryOptions(tenantId, { status: 'published', limit: 24 }),
    taxonomiesQueryOptions(tenantId),
  ]);
  return { dehydratedState };
}

export default function Home({ loaderData }: Route.ComponentProps) {
  return (
    <HydrationBoundary state={loaderData?.dehydratedState}>
      <HomePage />
    </HydrationBoundary>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
