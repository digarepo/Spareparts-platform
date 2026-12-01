/**
 * Tenant catalog mutation composition.
 *
 * @remarks Governed edits end in audit and correlation receipts; callers
 * invalidate list and detail queries on success.
 */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { TenantProductUpdateResponseSchema } from '@spareparts/contracts/tenant';
import type { TenantProductUpdateInput } from '@spareparts/contracts/tenant';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';

export type { TenantProductUpdateInput as MerchantProductUpdateInput } from '@spareparts/contracts/tenant';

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
