import {
  dehydrate,
  type DehydratedState,
  type FetchQueryOptions,
} from '@tanstack/react-query';

import { createStorefrontQueryClient } from './query-client';

/**
 * Per-request prefetch helper for SSR route loaders (STOREUI12-004).
 *
 * @remarks
 * - **Scope:** storefront route loaders.
 * - **Authority:** produces the dehydrated state that route components
 *   hand to `HydrationBoundary` so client hooks reuse prefetched data.
 * - **Invariants:** a fresh `QueryClient` per call means no cross-request
 *   cache leakage — user-private data can never leak into shared SSR
 *   output. `prefetchQuery` swallows fetch errors, so an API outage
 *   yields an empty dehydrated state and the client renders the explicit
 *   degraded state after hydration instead of a 500 document.
 */
export async function prefetchForRoute(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  options: ReadonlyArray<FetchQueryOptions<any, any, any, any>>,
): Promise<DehydratedState> {
  const client = createStorefrontQueryClient();
  await Promise.all(options.map((o) => client.prefetchQuery(o)));
  return dehydrate(client);
}
