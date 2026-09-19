import { dehydrate, HydrationBoundary } from '@tanstack/react-query';
import type { Route } from './+types/product';

import { createStorefrontQueryClient } from '../lib/query';
import { resolveTenantId } from '../lib/tenant/tenant-context';
import { productDetailQueryOptions } from '../features/catalog/queries';
import { queryKeys } from '../lib/query';
import type { ProductDetailView } from '../lib/contracts';
import { ProductDetailPage } from '../features/catalog/pages/product-detail-page';
import { NotFoundState } from '../shared/components/not-found-state';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

/**
 * SSR prefetch for SEO metadata and first render (STOREUI12-001/004/070).
 *
 * @remarks
 * Reads through the public catalog actor — never leaks private data into
 * shared SSR output. A failed prefetch yields an empty dehydrated state
 * and the client renders the explicit error state after hydration.
 */
export async function loader({ params, request }: Route.LoaderArgs) {
  const tenantId = resolveTenantId(new URL(request.url).search);
  const client = createStorefrontQueryClient();
  if (params.productId) {
    await client.prefetchQuery(
      productDetailQueryOptions(tenantId, params.productId),
    );
  }
  const detail = params.productId
    ? client.getQueryData<ProductDetailView>(
        queryKeys.product(tenantId ?? 'marketplace', params.productId),
      )
    : undefined;
  return {
    dehydratedState: dehydrate(client),
    productName: detail?.product.name ?? null,
    description: detail?.product.description ?? null,
  };
}

export function meta({ params, data }: Route.MetaArgs) {
  const name = data?.productName;
  return [
    { title: name ? `${name} — Spareparts` : 'Part — Spareparts' },
    ...(data?.description
      ? [{ name: 'description', content: data.description }]
      : []),
    {
      tagName: 'link',
      rel: 'canonical',
      href: `/products/${params.productId}`,
    },
    ...(name ? [{ property: 'og:title', content: name }] : []),
    { property: 'og:type', content: 'product' },
  ];
}

export default function Product({ params, loaderData }: Route.ComponentProps) {
  if (!params.productId) return <NotFoundState title="Product not found" />;
  return (
    <HydrationBoundary state={loaderData?.dehydratedState}>
      <ProductDetailPage productId={params.productId} />
    </HydrationBoundary>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
