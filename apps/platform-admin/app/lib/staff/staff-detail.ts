/**
 * Defines staff-detail query composition and platform role-governance mutation access.
 *
 * @remarks
 * - **Scope:** platform-admin staff detail and role assignment data access.
 * - **Authority:** validated platform staff-detail and role-mutation API responses.
 * - **Invariants:** role changes are explicit, permission-gated by the backend, contract-validated, and unavailable data is never fabricated.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AdminStaffDetailResponseSchema,
  AdminStaffMfaResetRequestSchema,
  AdminStaffMfaResetResponseSchema,
  AdminStaffPasswordResetRequestSchema,
  AdminStaffPasswordResetResponseSchema,
  AdminStaffRoleUpdateRequestSchema,
  AdminStaffRoleUpdateResponseSchema,
  AdminStaffSessionsRevokeRequestSchema,
  AdminStaffSessionsRevokeResponseSchema,
  AdminStaffStatusUpdateRequestSchema,
  AdminStaffStatusUpdateResponseSchema,
} from '@spareparts/contracts/admin';

import { apiClient } from '../api';
import { adminQueryKeys } from '../query/keys';
import { ADMIN_QUERY_STALE_TIME } from '../query/query-client';

export type {
  AdminStaffDetailResponse,
  AdminStaffRoleAssignment,
  AdminStaffRoleUpdateRequest,
  AdminStaffRoleUpdateResponse,
  AdminStaffSessionsRevokeRequest,
  AdminStaffSessionsRevokeResponse,
  AdminStaffStatusUpdateRequest,
  AdminStaffStatusUpdateResponse,
} from '@spareparts/contracts/admin';

/** Validated staff-detail response envelope. */
export const adminStaffDetailResponseSchema = AdminStaffDetailResponseSchema;

/** Validated staff role mutation request body. */
export const adminStaffRoleUpdateRequestSchema = AdminStaffRoleUpdateRequestSchema;

/** Validated staff role mutation response envelope. */
export const adminStaffRoleUpdateResponseSchema = AdminStaffRoleUpdateResponseSchema;

/** Validated staff status mutation request body. */
export const adminStaffStatusUpdateRequestSchema = AdminStaffStatusUpdateRequestSchema;

/** Validated staff status mutation response envelope. */
export const adminStaffStatusUpdateResponseSchema = AdminStaffStatusUpdateResponseSchema;

/** Validated staff session-revocation request body. */
export const adminStaffSessionsRevokeRequestSchema = AdminStaffSessionsRevokeRequestSchema;

/** Validated staff session-revocation response envelope. */
export const adminStaffSessionsRevokeResponseSchema = AdminStaffSessionsRevokeResponseSchema;

/**
 * Creates query options for one read-only staff detail envelope.
 *
 * @param staffId - Staff account identifier supplied by the route.
 * @returns TanStack Query options for the validated staff detail response.
 */
export function adminStaffDetailQueryOptions(staffId: string) {
  return {
    queryKey: adminQueryKeys.staffMember(staffId),
    queryFn: () =>
      apiClient.get(`/admin/staff/${encodeURIComponent(staffId)}`, {
        schema: adminStaffDetailResponseSchema,
        auth: 'required',
      }),
    staleTime: ADMIN_QUERY_STALE_TIME.staff,
  };
}

/**
 * Subscribes to one read-only staff detail envelope.
 *
 * @param staffId - Staff account identifier supplied by the route.
 * @returns TanStack Query result for staff detail.
 */
export function useAdminStaffDetailQuery(staffId: string) {
  return useQuery(adminStaffDetailQueryOptions(staffId));
}

/**
 * Subscribes to the platform role assignment mutation for one staff account.
 *
 * @param staffId - Staff account identifier supplied by the route.
 * @returns TanStack mutation for the contract-validated role transition.
 */
export function useAdminStaffRoleMutation(staffId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: unknown) => {
      const body = AdminStaffRoleUpdateRequestSchema.parse(input);
      return apiClient.post(`/admin/staff/${encodeURIComponent(staffId)}/roles`, body, {
        schema: AdminStaffRoleUpdateResponseSchema,
        auth: 'required',
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: adminQueryKeys.staffMember(staffId) });
      await queryClient.invalidateQueries({
        queryKey: [...adminQueryKeys.all, 'staff', 'list'],
      });
    },
  });
}

/**
 * Subscribes to the platform session-revocation mutation for one staff account.
 *
 * @param staffId - Staff account identifier supplied by the route.
 * @returns TanStack mutation for the contract-validated session revocation.
 */
export function useAdminStaffSessionsRevokeMutation(staffId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: unknown) => {
      const body = AdminStaffSessionsRevokeRequestSchema.parse(input);
      return apiClient.post(`/admin/staff/${encodeURIComponent(staffId)}/sessions/revoke`, body, {
        schema: AdminStaffSessionsRevokeResponseSchema,
        auth: 'required',
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: adminQueryKeys.staffMember(staffId) });
    },
  });
}

/**
 * Subscribes to the password-reset mutation for one staff account.
 *
 * @param staffId - Staff account identifier supplied by the route.
 * @returns TanStack mutation for the contract-validated reset action.
 *
 * @remarks
 * The response carries a one-time temporary password; callers must present it
 * once and never persist it.
 */
export function useAdminStaffPasswordResetMutation(staffId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: unknown) => {
      const body = AdminStaffPasswordResetRequestSchema.parse(input);
      return apiClient.post(
        `/admin/staff/${encodeURIComponent(staffId)}/password/reset`,
        body,
        {
          schema: AdminStaffPasswordResetResponseSchema,
          auth: 'required',
        },
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: adminQueryKeys.staffMember(staffId) });
    },
  });
}

/**
 * Subscribes to the MFA-reset mutation for one staff account.
 *
 * @param staffId - Staff account identifier supplied by the route.
 * @returns TanStack mutation for the contract-validated reset action.
 *
 * @remarks
 * The request requires typed email confirmation plus a reason; the action
 * disables the member's enrollment, destroys recovery codes, revokes every
 * active session, and records a `reset_staff_mfa` governance event.
 */
export function useAdminStaffMfaResetMutation(staffId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: unknown) => {
      const body = AdminStaffMfaResetRequestSchema.parse(input);
      return apiClient.post(
        `/admin/staff/${encodeURIComponent(staffId)}/mfa/reset`,
        body,
        {
          schema: AdminStaffMfaResetResponseSchema,
          auth: 'required',
        },
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: adminQueryKeys.staffMember(staffId) });
    },
  });
}

/**
 * Subscribes to the platform lifecycle mutation for one staff account.
 *
 * @param staffId - Staff account identifier supplied by the route.
 * @returns TanStack mutation for the contract-validated status transition.
 */
export function useAdminStaffStatusMutation(staffId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: unknown) => {
      const body = AdminStaffStatusUpdateRequestSchema.parse(input);
      return apiClient.post(`/admin/staff/${encodeURIComponent(staffId)}/status`, body, {
        schema: AdminStaffStatusUpdateResponseSchema,
        auth: 'required',
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: adminQueryKeys.staffMember(staffId) });
      await queryClient.invalidateQueries({
        queryKey: [...adminQueryKeys.all, 'staff', 'list'],
      });
    },
  });
}
