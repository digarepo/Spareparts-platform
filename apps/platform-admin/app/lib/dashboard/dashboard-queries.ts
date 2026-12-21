/**
 * Defines read-only dashboard data queries and backend capability boundaries.
 *
 * @remarks
 * - **Scope:** platform-admin dashboard data access.
 * - **Authority:** backend health/search/tenant/payment contracts.
 * - **Invariants:** dashboard queries are read-only, responses are aggregate-only and no tenant/payment operational record details are exposed.
 */

import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import {
  AdminPaymentMetricsResponseSchema,
  AdminTenantMetricsResponseSchema,
  type AdminPaymentMetricsWindow,
} from '@spareparts/contracts/admin';

import { apiClient } from '../api';
import { adminQueryKeys } from '../query/keys';
import { ADMIN_QUERY_STALE_TIME } from '../query/query-client';

const dependencyStateSchema = z.enum(['ok', 'unavailable']);

/** Validated public readiness payload returned by the API health boundary. */
export const adminPlatformHealthSchema = z.object({
  ok: z.boolean(),
  dependencies: z.object({
    postgres: dependencyStateSchema,
    redis: dependencyStateSchema,
  }),
});

/** Validated platform search index-status payload. */
export const adminSearchHealthSchema = z.object({
  provider: z.enum(['postgres', 'elasticsearch']),
  indexes: z.array(
    z.object({
      id: z.string(),
      indexName: z.string(),
      entityType: z.string(),
      version: z.number(),
      mappingHash: z.string(),
      active: z.boolean(),
      rebuildState: z.enum(['building', 'ready', 'failed']),
      lastRebuildAt: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
  warnings: z.array(z.string()),
});

export type AdminPlatformHealth = z.infer<typeof adminPlatformHealthSchema>;
export type AdminSearchHealth = z.infer<typeof adminSearchHealthSchema>;

/**
 * Creates query options for the public platform readiness summary.
 *
 * @returns TanStack Query options for the health summary.
 */
export function platformHealthSummaryQueryOptions() {
  return {
    queryKey: [...adminQueryKeys.dashboard(), 'platform-health'] as const,
    queryFn: () =>
      apiClient.get('/health/ready', {
        schema: adminPlatformHealthSchema,
        auth: 'none',
        acceptedErrorStatuses: [503],
      }),
    staleTime: ADMIN_QUERY_STALE_TIME.dashboard,
  };
}

/**
 * Creates query options for the authenticated platform search health summary.
 *
 * @returns TanStack Query options for the search health summary.
 */
export function searchHealthSummaryQueryOptions() {
  return {
    queryKey: [...adminQueryKeys.dashboard(), 'search-health'] as const,
    queryFn: () =>
      apiClient.get('/admin/search/index-status', {
        schema: adminSearchHealthSchema,
        auth: 'required',
      }),
    staleTime: ADMIN_QUERY_STALE_TIME.dashboard,
  };
}

/**
 * Creates query options for privacy-safe tenant lifecycle aggregate metrics.
 *
 * @returns TanStack Query options for aggregate tenant metrics.
 */
export function tenantStatusCountsQueryOptions() {
  return {
    queryKey: [...adminQueryKeys.dashboard(), 'tenant-metrics'] as const,
    queryFn: () =>
      apiClient.get('/admin/tenants/metrics', {
        schema: AdminTenantMetricsResponseSchema,
        auth: 'required',
      }),
    staleTime: ADMIN_QUERY_STALE_TIME.dashboard,
  };
}

/**
 * Creates query options for privacy-safe aggregate payment metrics.
 *
 * @param window - Bounded server-side aggregation window.
 * @returns TanStack Query options for aggregate payment metrics.
 */
export function paymentsReliabilityQueryOptions(window: AdminPaymentMetricsWindow = '7d') {
  return {
    queryKey: [...adminQueryKeys.dashboard(), 'payment-metrics', window] as const,
    queryFn: () =>
      apiClient.get(`/admin/payments/metrics?${new URLSearchParams({ window })}`, {
        schema: AdminPaymentMetricsResponseSchema,
        auth: 'required',
      }),
    staleTime: ADMIN_QUERY_STALE_TIME.dashboard,
  };
}

/**
 * Subscribes to the read-only platform readiness summary.
 *
 * @returns The platform health query result.
 */
export function usePlatformHealthSummaryQuery() {
  return useQuery(platformHealthSummaryQueryOptions());
}

/**
 * Subscribes to the read-only platform search health summary.
 *
 * @returns The search health query result.
 */
export function useSearchHealthSummaryQuery() {
  return useQuery(searchHealthSummaryQueryOptions());
}

/**
 * Subscribes to the explicit tenant-status capability boundary.
 *
 * @returns The tenant capability query result.
 */
export function useTenantStatusCountsQuery() {
  return useQuery(tenantStatusCountsQueryOptions());
}

/**
 * Subscribes to the explicit payments-reliability capability boundary.
 *
 * @returns The payments capability query result.
 */
export function usePaymentsReliabilityQuery(window: AdminPaymentMetricsWindow = '7d') {
  return useQuery(paymentsReliabilityQueryOptions(window));
}
