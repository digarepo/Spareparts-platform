/**
 * Tenant staff detail query composition.
 *
 * @remarks
 * - **Scope:** merchant-dashboard staff detail data access.
 * - **Authority:** validated `/tenant/staff/:staffId` responses only.
 * - **Invariants:** unknown or cross-tenant ids surface as normalized errors;
 *   detail data is never fabricated or extrapolated from list rows.
 */

import { useQuery } from '@tanstack/react-query';
import { TenantStaffDetailResponseSchema } from '@spareparts/contracts/tenant';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';
import { MERCHANT_QUERY_STALE_TIME } from '../query/query-client';

export type { TenantStaffDetailResponse as MerchantStaffDetailResponse } from '@spareparts/contracts/tenant';

/** Validated staff detail response envelope. */
export const merchantStaffDetailResponseSchema = TenantStaffDetailResponseSchema;

/**
 * Creates query options for one tenant staff detail.
 *
 * @param staffId - Staff account identifier from the route parameter.
 * @returns TanStack Query options for the validated detail response.
 */
export function merchantStaffDetailQueryOptions(staffId: string) {
  return {
    queryKey: merchantQueryKeys.staffMember(staffId),
    queryFn: () =>
      apiClient.get(`/tenant/staff/${encodeURIComponent(staffId)}`, {
        schema: merchantStaffDetailResponseSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

/**
 * Subscribes to one tenant staff detail.
 *
 * @param staffId - Staff account identifier from the route parameter.
 * @returns TanStack Query result for the detail response.
 */
export function useMerchantStaffDetailQuery(staffId: string) {
  return useQuery(merchantStaffDetailQueryOptions(staffId));
}
