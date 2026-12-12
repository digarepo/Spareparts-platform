/**
 * Merchant classification composition backed by canonical catalog taxonomy endpoints.
 *
 * @remarks
 * Platform taxonomy is read-only shared structure. Tenant-defined taxonomy remains
 * isolated to the current merchant. This module composes reads and explicit
 * classification assignments only; it does not expose taxonomy structure management.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';
import { MERCHANT_QUERY_STALE_TIME } from '../query/query-client';

export const MerchantTaxonomyNodeSchema = z.object({
  id: z.string().min(1),
  parentId: z.string().min(1).nullable(),
  label: z.string().min(1),
  metadata: z.record(z.string(), z.unknown().optional()).optional(),
  isPlatformOwned: z.boolean().optional(),
});
export type MerchantTaxonomyNode = z.infer<typeof MerchantTaxonomyNodeSchema>;

export const MerchantTaxonomyListSchema = z.object({
  taxonomies: z.array(MerchantTaxonomyNodeSchema),
  total: z.number().int().nonnegative(),
});

export const MerchantClassificationAssignmentSchema = z.object({
  productId: z.string().min(1),
  taxonomyId: z.string().min(1),
  tenantId: z.string().min(1),
  assignedAt: z.string().min(1),
  assignedBy: z.string().nullable(),
  auditReference: z.string().min(1).optional(),
});
export type MerchantClassificationAssignment = z.infer<
  typeof MerchantClassificationAssignmentSchema
>;

export const MerchantClassificationListSchema = z.object({
  assignments: z.array(MerchantClassificationAssignmentSchema),
  total: z.number().int().nonnegative(),
});

export const MerchantClassificationMutationSchema = MerchantClassificationAssignmentSchema.extend({
  auditReference: z.string().min(1),
});

/** Lists taxonomy nodes visible to the current tenant. */
export function merchantTaxonomyListQueryOptions() {
  return {
    queryKey: [...merchantQueryKeys.all, 'catalog', 'taxonomies'] as const,
    queryFn: () =>
      apiClient.get('/catalog/taxonomies', {
        schema: MerchantTaxonomyListSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

/** Lists explicit classification assignments for one product. */
export function merchantProductClassificationsQueryOptions(productId: string) {
  return {
    queryKey: [...merchantQueryKeys.product(productId), 'classifications'] as const,
    queryFn: () =>
      apiClient.get(`/catalog/products/${encodeURIComponent(productId)}/classifications`, {
        schema: MerchantClassificationListSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

export function useMerchantTaxonomyListQuery() {
  return useQuery(merchantTaxonomyListQueryOptions());
}

export function useMerchantProductClassificationsQuery(productId: string) {
  return useQuery(merchantProductClassificationsQueryOptions(productId));
}

async function invalidateClassificationQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  productId: string,
) {
  await queryClient.invalidateQueries({
    queryKey: [...merchantQueryKeys.product(productId), 'classifications'],
  });
  await queryClient.invalidateQueries({ queryKey: merchantQueryKeys.product(productId) });
}

/** Assigns a product to an existing visible taxonomy node. */
export function useMerchantClassificationAssignMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { taxonomyId: string; reason: string }) =>
      apiClient.post(
        `/catalog/products/${encodeURIComponent(productId)}/classifications`,
        { productId, taxonomyId: input.taxonomyId, reason: input.reason },
        { schema: MerchantClassificationMutationSchema, auth: 'required' },
      ),
    onSuccess: async () => {
      await invalidateClassificationQueries(queryClient, productId);
    },
  });
}

/** Removes an explicit product classification while preserving taxonomy history. */
export function useMerchantClassificationUnassignMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { taxonomyId: string; reason: string }) => {
      const result = await apiClient.delete(
        `/catalog/products/${encodeURIComponent(productId)}/classifications/${encodeURIComponent(input.taxonomyId)}`,
        {
          body: { reason: input.reason },
          schema: z.object({
            message: z.string().min(1),
            auditReference: z.string().min(1),
            correlationReference: z.string().min(1),
          }),
          auth: 'required',
        },
      );
      if (!result) throw new Error('Classification removal returned no receipt');
      return result;
    },
    onSuccess: async () => {
      await invalidateClassificationQueries(queryClient, productId);
    },
  });
}
