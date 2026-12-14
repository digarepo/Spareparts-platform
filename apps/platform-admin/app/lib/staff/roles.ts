/**
 * Defines read-only platform roles-and-permissions query composition.
 *
 * @remarks
 * - **Scope:** platform-admin roles and permissions matrix data access.
 * - **Authority:** validated platform roles-list API responses.
 * - **Invariants:** access is read-only and permission-gated, and unavailable backend data is never fabricated.
 */

import { useQuery } from '@tanstack/react-query';
import { AdminRolesListResponseSchema } from '@spareparts/contracts/admin';

import { apiClient } from '../api';
import { adminQueryKeys } from '../query/keys';
import { ADMIN_QUERY_STALE_TIME } from '../query/query-client';

export type {
  AdminPlatformRole,
  AdminRolePermission,
  AdminRolesListResponse,
} from '@spareparts/contracts/admin';

/** Validated roles and permissions matrix response envelope. */
export const adminRolesListResponseSchema = AdminRolesListResponseSchema;

/**
 * Creates query options for the read-only platform roles and permissions matrix.
 *
 * @returns TanStack Query options for the validated roles-list response.
 */
export function adminRolesQueryOptions() {
  return {
    queryKey: adminQueryKeys.roles(),
    queryFn: () =>
      apiClient.get('/admin/roles', {
        schema: adminRolesListResponseSchema,
        auth: 'required',
      }),
    staleTime: ADMIN_QUERY_STALE_TIME.staff,
  };
}

/**
 * Subscribes to the read-only platform roles and permissions matrix.
 *
 * @returns TanStack Query result for the roles-list response.
 */
export function useAdminRolesQuery() {
  return useQuery(adminRolesQueryOptions());
}
