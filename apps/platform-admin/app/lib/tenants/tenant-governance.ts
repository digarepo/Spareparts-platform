/**
 * Defines platform tenant-governance mutation access.
 *
 * @remarks
 * - **Scope:** platform-admin tenant lifecycle transitions.
 * - **Authority:** validated tenant-status mutation responses.
 * - **Invariants:** mutations are explicit, permission-gated by the backend, and response data is contract-validated.
 */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AdminTenantGovernanceFlagCodeSchema,
  AdminTenantGovernanceFlagUpdateRequestSchema,
  AdminTenantGovernanceFlagUpdateResponseSchema,
  AdminTenantStatusUpdateRequestSchema,
  AdminTenantStatusUpdateResponseSchema,
  AdminTenantVerificationUpdateRequestSchema,
  AdminTenantVerificationUpdateResponseSchema,
} from '@spareparts/contracts/admin';

import { apiClient } from '../api';
import { adminQueryKeys } from '../query/keys';

export type {
  AdminTenantGovernanceFlagCode,
  AdminTenantGovernanceFlagUpdateRequest,
  AdminTenantGovernanceFlagUpdateResponse,
  AdminTenantStatusUpdateRequest,
  AdminTenantStatusUpdateResponse,
} from '@spareparts/contracts/admin';

/** Validated tenant lifecycle mutation request body. */
export const adminTenantStatusUpdateRequestSchema = AdminTenantStatusUpdateRequestSchema;

/** Validated tenant lifecycle mutation response envelope. */
export const adminTenantStatusUpdateResponseSchema = AdminTenantStatusUpdateResponseSchema;

/** Bounded governance/compliance flag codes available to platform administrators. */
export const adminTenantGovernanceFlagOptions = AdminTenantGovernanceFlagCodeSchema.options;

/** Validated tenant governance flag mutation request body. */
export const adminTenantGovernanceFlagUpdateRequestSchema =
  AdminTenantGovernanceFlagUpdateRequestSchema;

/** Validated tenant governance flag mutation response envelope. */
export const adminTenantGovernanceFlagUpdateResponseSchema =
  AdminTenantGovernanceFlagUpdateResponseSchema;

/**
 * Subscribes to the tenant lifecycle mutation for one tenant.
 *
 * @param tenantId - Tenant identifier supplied by the route.
 * @returns TanStack mutation for the contract-validated lifecycle transition.
 */
export function useAdminTenantStatusMutation(tenantId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: unknown) => {
      const body = AdminTenantStatusUpdateRequestSchema.parse(input);
      return apiClient.post(`/admin/tenants/${encodeURIComponent(tenantId)}/status`, body, {
        schema: AdminTenantStatusUpdateResponseSchema,
        auth: 'required',
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: adminQueryKeys.tenant(tenantId) });
      await queryClient.invalidateQueries({
        queryKey: [...adminQueryKeys.all, 'tenants', 'list'],
      });
    },
  });
}

/**
 * Subscribes to the bounded tenant governance flag mutation for one tenant.
 *
 * @param tenantId - Tenant identifier supplied by the route.
 * @returns TanStack mutation for the contract-validated flag transition.
 */
export function useAdminTenantGovernanceFlagMutation(tenantId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: unknown) => {
      const body = AdminTenantGovernanceFlagUpdateRequestSchema.parse(input);
      return apiClient.post(`/admin/tenants/${encodeURIComponent(tenantId)}/flags`, body, {
        schema: AdminTenantGovernanceFlagUpdateResponseSchema,
        auth: 'required',
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: adminQueryKeys.tenant(tenantId) });
    },
  });
}

/** Contract-validated licensing-verification mutation for one tenant. */
export function useAdminTenantVerificationMutation(tenantId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: unknown) => {
      const body = AdminTenantVerificationUpdateRequestSchema.parse(input);
      return apiClient.post(`/admin/tenants/${encodeURIComponent(tenantId)}/verification`, body, {
        schema: AdminTenantVerificationUpdateResponseSchema,
        auth: 'required',
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: adminQueryKeys.tenant(tenantId) });
    },
  });
}

/** Compliance document metadata row for platform licensing review. */
export interface AdminTenantComplianceDocument {
  id: string;
  documentType: string;
  status: string;
  fileName: string;
  contentType: string;
  byteSize: number;
  createdAt: string;
}

/** Loads compliance document metadata for one tenant's licensing review. */
export async function fetchAdminTenantComplianceDocuments(
  tenantId: string,
): Promise<{ documents: AdminTenantComplianceDocument[] }> {
  const { z } = await import('zod');
  return apiClient.get(`/admin/tenants/${encodeURIComponent(tenantId)}/documents`, {
    schema: z.object({
      documents: z.array(
        z.object({
          id: z.string(),
          documentType: z.string(),
          status: z.string(),
          fileName: z.string(),
          contentType: z.string(),
          byteSize: z.number(),
          createdAt: z.string(),
        }),
      ),
    }),
    auth: 'required',
  });
}
