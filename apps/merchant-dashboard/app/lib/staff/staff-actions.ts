/**
 * Tenant staff governance mutations: role assignment/revocation and status control.
 *
 * @remarks
 * - **Scope:** tenant staff access governance inside the caller's own tenant.
 * - **Authority:** `/tenant/staff/:staffId/*` endpoints; every mutation requires a
 *   human-entered reason and returns the audit reference for receipt display.
 * - **Invariants:** owner-lockout protection is enforced server-side; the client
 *   surfaces server outcomes verbatim and never fabricates success.
 */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  TenantStaffMutationResponseSchema,
  type TenantStaffMutationResponse,
} from '@spareparts/contracts/tenant';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';

export type MerchantStaffMutationResponse = TenantStaffMutationResponse;

export type MerchantStaffAction =
  | { kind: 'assign-role'; staffId: string; roleCode: string; reason: string }
  | { kind: 'revoke-role'; staffId: string; roleCode: string; reason: string }
  | { kind: 'disable'; staffId: string; reason: string }
  | { kind: 'reactivate'; staffId: string; reason: string };

function endpointFor(action: MerchantStaffAction): { path: string; body: unknown } {
  switch (action.kind) {
    case 'assign-role':
      return {
        path: `/tenant/staff/${action.staffId}/roles/assign`,
        body: { roleCode: action.roleCode, reason: action.reason },
      };
    case 'revoke-role':
      return {
        path: `/tenant/staff/${action.staffId}/roles/revoke`,
        body: { roleCode: action.roleCode, reason: action.reason },
      };
    case 'disable':
      return {
        path: `/tenant/staff/${action.staffId}/disable`,
        body: { reason: action.reason },
      };
    case 'reactivate':
      return {
        path: `/tenant/staff/${action.staffId}/reactivate`,
        body: { reason: action.reason },
      };
  }
}

/**
 * Provides the tenant staff governance mutation bound to list invalidation.
 *
 * @returns TanStack mutation for one staff governance action at a time.
 */
export function useMerchantStaffActionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: MerchantStaffAction) => {
      const { path, body } = endpointFor(action);
      return apiClient.post(path, body, {
        auth: 'required',
        schema: TenantStaffMutationResponseSchema,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [...merchantQueryKeys.all, 'staff'] });
    },
  });
}
