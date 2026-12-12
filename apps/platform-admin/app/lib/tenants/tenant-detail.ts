/**
 * Defines read-only tenant-detail query composition.
 *
 * @remarks
 * - **Scope:** platform-admin tenant detail data access.
 * - **Authority:** validated platform tenant-detail API responses.
 * - **Invariants:** detail access is read-only, aggregate-only, and unavailable data is never fabricated.
 */

import { useQuery } from '@tanstack/react-query';
import { AdminTenantDetailResponseSchema } from '@spareparts/contracts/admin';

import { apiClient } from '../api';
import { adminQueryKeys } from '../query/keys';
import { ADMIN_QUERY_STALE_TIME } from '../query/query-client';

export type { AdminTenantDetailResponse } from '@spareparts/contracts/admin';

/** Validated tenant-detail response envelope. */
export const adminTenantDetailResponseSchema = AdminTenantDetailResponseSchema;

/**
 * Creates query options for one read-only tenant detail envelope.
 *
 * @param tenantId - Tenant identifier supplied by the route.
 * @returns TanStack Query options for the validated tenant detail response.
 */
export function adminTenantDetailQueryOptions(tenantId: string) {
  return {
    queryKey: adminQueryKeys.tenant(tenantId),
    queryFn: () =>
      apiClient.get(`/admin/tenants/${encodeURIComponent(tenantId)}`, {
        schema: adminTenantDetailResponseSchema,
        auth: 'required',
      }),
    staleTime: ADMIN_QUERY_STALE_TIME.tenants,
  };
}

/**
 * Subscribes to one read-only tenant detail envelope.
 *
 * @param tenantId - Tenant identifier supplied by the route.
 * @returns TanStack Query result for tenant detail.
 */
export function useAdminTenantDetailQuery(tenantId: string) {
  return useQuery(adminTenantDetailQueryOptions(tenantId));
}
