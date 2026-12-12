/**
 * Tenant dashboard aggregation query composition.
 *
 * @remarks
 * - **Scope:** merchant-dashboard overview data access.
 * - **Authority:** validated `/tenant/dashboard` snapshots only.
 * - **Invariants:** figures are never extrapolated or fabricated; unavailable
 *   data surfaces through the explicit widget states.
 */

import { useQuery } from '@tanstack/react-query';
import {
  TenantDashboardResponseSchema,
  TenantDashboardTrendsResponseSchema,
  type TenantDashboardTrendsWindow,
} from '@spareparts/contracts/tenant';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';
import { MERCHANT_QUERY_STALE_TIME } from '../query/query-client';

export type {
  TenantDashboardResponse as MerchantDashboardResponse,
  TenantDashboardTrendsResponse as MerchantDashboardTrendsResponse,
  TenantDashboardTrendsWindow as MerchantDashboardTrendsWindow,
} from '@spareparts/contracts/tenant';

/** Validated dashboard snapshot envelope. */
export const merchantDashboardResponseSchema = TenantDashboardResponseSchema;

/**
 * Creates query options for the tenant dashboard snapshot.
 *
 * @returns TanStack Query options for the validated snapshot.
 */
export function merchantDashboardQueryOptions(options?: { enabled?: boolean }) {
  return {
    queryKey: merchantQueryKeys.dashboard(),
    queryFn: () =>
      apiClient.get('/tenant/dashboard', {
        schema: merchantDashboardResponseSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
    enabled: options?.enabled ?? true,
  };
}

/**
 * Subscribes to the tenant dashboard snapshot.
 *
 * @returns TanStack Query result for the dashboard snapshot.
 */
export function useMerchantDashboardQuery(options?: { enabled?: boolean }) {
  return useQuery(merchantDashboardQueryOptions(options));
}

/**
 * Creates query options for bounded tenant dashboard trend series.
 *
 * @param window - Bounded server-side aggregation window.
 * @param options - Query enablement options.
 * @returns TanStack Query options for validated trend data.
 */
export function merchantDashboardTrendsQueryOptions(
  window: TenantDashboardTrendsWindow,
  options?: { enabled?: boolean },
) {
  return {
    queryKey: [...merchantQueryKeys.dashboard(), 'trends', window],
    queryFn: () =>
      apiClient.get(`/tenant/dashboard/trends?${new URLSearchParams({ window })}`, {
        schema: TenantDashboardTrendsResponseSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
    enabled: options?.enabled ?? true,
  };
}

/**
 * Subscribes to bounded tenant dashboard trend series.
 *
 * @param window - Bounded server-side aggregation window.
 * @param options - Query enablement options.
 * @returns TanStack Query result for the dashboard trends.
 */
export function useMerchantDashboardTrendsQuery(
  window: TenantDashboardTrendsWindow,
  options?: { enabled?: boolean },
) {
  return useQuery(merchantDashboardTrendsQueryOptions(window, options));
}
