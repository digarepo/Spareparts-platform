import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

import { addApiUnauthorizedHandler, ApiError, ContractValidationError } from '../api';
import { clearStoredAuthTokens } from '../auth/session-storage';

export const MERCHANT_QUERY_STALE_TIME = {
  authSession: 30_000,
  dashboard: 30_000,
  tenants: 30_000,
  staff: 30_000,
  policies: 60_000,
  searchGovernance: 60_000,
  payments: 15_000,
  audit: 15_000,
  systemHealth: 10_000,
  profile: 30_000,
} as const;

export function shouldRetryMerchantQuery(failureCount: number, error: unknown): boolean {
  if (error instanceof ContractValidationError) return false;

  if (error instanceof ApiError) {
    if (error.code === 'REQUEST_ABORTED' || error.code === 'AUTH_TOKEN_MISSING') return false;
    if (error.status >= 400 && error.status < 500) return false;
  }

  return failureCount < 1;
}

export function createMerchantQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 0,
        gcTime: 5 * 60_000,
        retry: shouldRetryMerchantQuery,
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
      },
      mutations: {
        retry: 0,
      },
    },
  });
}

let browserAdminQueryClient: QueryClient | undefined;

export function getMerchantQueryClient(): QueryClient {
  browserAdminQueryClient ??= createMerchantQueryClient();
  return browserAdminQueryClient;
}

export function scheduleMerchantQueryCacheClear(
  client: QueryClient = getMerchantQueryClient(),
): void {
  setTimeout(() => client.clear(), 0);
}

export function MerchantQueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(() => getMerchantQueryClient());
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

addApiUnauthorizedHandler(() => {
  clearStoredAuthTokens();
  scheduleMerchantQueryCacheClear();
});
