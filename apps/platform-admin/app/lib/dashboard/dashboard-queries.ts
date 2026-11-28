/**
 * Defines read-only dashboard data queries and backend capability boundaries.
 *
 * @remarks
 * - **Scope:** platform-admin dashboard data access.
 * - **Authority:** backend health/search contracts plus explicit client-side capability registry.
 * - **Invariants:** dashboard queries are read-only, unavailable backend capabilities are explicit, and no tenant/payment operational data is fabricated.
 */

import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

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

/** Explicit client-side availability status for a dashboard capability. */
export interface AdminDashboardCapabilityStatus {
  /** Whether a backend contract currently exists for the capability. */
  available: false;
  /** Safe explanation of the missing backend capability. */
  reason: string;
}

function capabilityStatus(reason: string): AdminDashboardCapabilityStatus {
  return { available: false, reason };
}

const tenantStatusCapability = capabilityStatus(
  'Tenant lifecycle status counts are not currently exposed through a platform-safe aggregate backend contract.',
);
const paymentsReliabilityCapability = capabilityStatus(
  'Privacy-safe aggregated payment reliability metrics are not currently exposed through a platform backend contract.',
);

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
 * Creates query options representing the explicit tenant-status capability boundary.
 *
 * @returns TanStack Query options for the tenant capability status.
 */
export function tenantStatusCountsQueryOptions() {
  return {
    queryKey: [...adminQueryKeys.dashboard(), 'tenant-status-capability'] as const,
    queryFn: async () => tenantStatusCapability,
    staleTime: Number.POSITIVE_INFINITY,
  };
}

/**
 * Creates query options representing the explicit payments-reliability capability boundary.
 *
 * @returns TanStack Query options for the payments capability status.
 */
export function paymentsReliabilityQueryOptions() {
  return {
    queryKey: [...adminQueryKeys.dashboard(), 'payments-reliability-capability'] as const,
    queryFn: async () => paymentsReliabilityCapability,
    staleTime: Number.POSITIVE_INFINITY,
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
export function usePaymentsReliabilityQuery() {
  return useQuery(paymentsReliabilityQueryOptions());
}
