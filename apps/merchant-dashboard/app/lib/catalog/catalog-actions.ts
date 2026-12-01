/**
 * Tenant catalog mutation composition.
 *
 * @remarks Governed edits end in audit and correlation receipts; callers
 * invalidate list and detail queries on success.
 */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  TenantProductCreateResponseSchema,
  TenantProductUpdateResponseSchema,
} from '@spareparts/contracts/tenant';
import type {
  TenantProductCreateInput,
  TenantProductUpdateInput,
} from '@spareparts/contracts/tenant';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';

export type {
  TenantProductCreateInput as MerchantProductCreateInput,
  TenantProductUpdateInput as MerchantProductUpdateInput,
} from '@spareparts/contracts/tenant';

/**
 * Creates a product with its initial variant.
 *
 * @returns Mutation for `POST /tenant/catalog/products`.
 */
export function useMerchantProductCreateMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TenantProductCreateInput) =>
      apiClient.post('/tenant/catalog/products', input, {
        schema: TenantProductCreateResponseSchema,
        auth: 'required',
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: [...merchantQueryKeys.all, 'catalog', 'products', 'list'],
      });
    },
  });
}

/**
 * Applies a governed product edit.
 *
 * @returns Mutation for `PATCH /tenant/catalog/products/:productId`.
 */
export function useMerchantProductUpdateMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TenantProductUpdateInput) =>
      apiClient.patch(`/tenant/catalog/products/${encodeURIComponent(productId)}`, input, {
        schema: TenantProductUpdateResponseSchema,
        auth: 'required',
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: merchantQueryKeys.product(productId) });
      await queryClient.invalidateQueries({
        queryKey: [...merchantQueryKeys.all, 'catalog', 'products', 'list'],
      });
    },
  });
}
