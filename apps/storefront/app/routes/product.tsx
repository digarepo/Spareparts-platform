import { dehydrate, HydrationBoundary } from '@tanstack/react-query';
import type { Route } from './+types/product';

import { createStorefrontQueryClient } from '../lib/query';
import { resolveTenantId } from '../lib/tenant/tenant-context';
import {
  productDetailQueryOptions,
  productsQueryOptions,
  taxonomiesQueryOptions,
} from '../features/catalog/queries';
import { queryKeys } from '../lib/query';
import type { ProductDetailView } from '../lib/contracts';
import { ProductDetailPage } from '../features/catalog/pages/product-detail-page';
import { NotFoundState } from '../shared/components/not-found-state';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';
import { canonicalStorefrontUrl, storefrontMetadata } from '../lib/seo';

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
    await client.prefetchQuery(productDetailQueryOptions(tenantId, params.productId));
  }
  await client.prefetchQuery(taxonomiesQueryOptions(tenantId));
  const detail = params.productId
    ? client.getQueryData<ProductDetailView>(
        queryKeys.product(tenantId ?? 'marketplace', params.productId),
      )
    : undefined;
  // Related taxonomy siblings render in the first paint too: the anchor is
  // the product's own classification, readable once the detail prefetch
  // resolves. Mirrors the RelatedItemsSection query exactly (limit 5 + 1
  // exclusion headroom).
  const siblingTaxonomyId = detail?.product.taxonomyIds?.[0];
  if (siblingTaxonomyId) {
    await client.prefetchQuery(
      productsQueryOptions(tenantId, {
        status: 'published',
        taxonomyId: siblingTaxonomyId,
        page: 0,
        limit: 6,
      }),
    );
  }
  return {
    dehydratedState: dehydrate(client),
    productName: detail?.product.name ?? null,
    description: detail?.product.description ?? null,
    canonicalUrl: canonicalStorefrontUrl(
      `/products/${encodeURIComponent(params.productId ?? '')}`,
      request.url,
    ),
  };
}

export function meta({ params, data }: Route.MetaArgs) {
  const name = data?.productName ?? 'Part details';
  return storefrontMetadata({
    title: name,
    description:
      data?.description ??
      'View this published automotive part, seller attribution, variants, and purchase options.',
    canonicalUrl:
      data?.canonicalUrl ??
      canonicalStorefrontUrl(`/products/${encodeURIComponent(params.productId ?? '')}`),
    type: 'product',
  });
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
