import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

/**
 * Storefront QueryClient (STOREUI12-004).
 *
 * @remarks
 * - `staleTime` keeps SSR-prefetched catalog data from refetching on
 *   hydration.
 * - Retries are limited: fail fast into explicit degraded states.
 * - A fresh client per provider instance prevents cross-request cache
 *   leakage during SSR.
 */
export function createStorefrontQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        gcTime: 5 * 60_000,
        retry: (failureCount, error) => {
          const status = (error as { status?: number }).status;
          if (status && status >= 400 && status < 500) return false;
          return failureCount < 2;
        },
        refetchOnWindowFocus: false,
      },
      mutations: { retry: 0 },
    },
  });
}

export function StorefrontQueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(() => createStorefrontQueryClient());
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
