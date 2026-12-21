/**
 * Merchant catalog mutation composition backed by canonical `/catalog` endpoints.
 *
 * @remarks Governed edits end in audit and correlation receipts. Stock is never
 * a catalog attribute: optional opening stock initializes operational inventory
 * exactly once through the inventory domain, and later stock changes go through
 * inventory adjustments only.
 */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  TenantProductCreateResponseSchema,
  TenantProductUpdateResponseSchema,
  type TenantProductCreateInput,
  type TenantProductUpdateInput,
} from '@spareparts/contracts/tenant';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';
import { CanonicalProductMutationResponseSchema, toMerchantProductDetail } from './catalog';

export type {
  TenantProductCreateInput as MerchantProductCreateInput,
  TenantProductUpdateInput as MerchantProductUpdateInput,
} from '@spareparts/contracts/tenant';

type CanonicalMutationResponse = typeof CanonicalProductMutationResponseSchema extends never
  ? never
  : import('zod').infer<typeof CanonicalProductMutationResponseSchema>;

function toMerchantMutationResponse(response: CanonicalMutationResponse) {
  return {
    product: toMerchantProductDetail(response.product),
    auditReference: response.auditReference,
    correlationReference: response.correlationReference,
    ...(response.inventoryInitialization
      ? { inventoryInitialization: response.inventoryInitialization }
      : {}),
  };
}

async function invalidateCatalogQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  productId?: string,
) {
  if (productId) {
    await queryClient.invalidateQueries({ queryKey: merchantQueryKeys.product(productId) });
  }
  await queryClient.invalidateQueries({
    queryKey: [...merchantQueryKeys.all, 'catalog', 'products', 'list'],
  });
  await queryClient.invalidateQueries({ queryKey: merchantQueryKeys.dashboard() });
}

/** Creates a product with its initial variant through `POST /catalog/products`. */
export function useMerchantProductCreateMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: TenantProductCreateInput) => {
      const response = await apiClient.post(
        '/catalog/products',
        {
          name: input.name,
          description: input.description ?? undefined,
          reason: input.reason,
          initialVariant: {
            name: input.initialVariant.name,
            sku: input.initialVariant.sku,
            price: input.initialVariant.price ?? undefined,
            openingStock: input.initialVariant.openingStock ?? undefined,
          },
        },
        { schema: CanonicalProductMutationResponseSchema, auth: 'required' },
      );
      return TenantProductCreateResponseSchema.parse(toMerchantMutationResponse(response));
    },
    onSuccess: async () => {
      await invalidateCatalogQueries(queryClient);
    },
  });
}

/**
 * Applies a governed product edit. Product fields use `PATCH /catalog/products/:id`;
 * variant changes use the canonical variant endpoint because variant identity
 * is a separate catalog aggregate.
 */
export function useMerchantProductUpdateMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: TenantProductUpdateInput) => {
      let response: CanonicalMutationResponse | null = null;
      const productPayload: Record<string, unknown> = { reason: input.reason };
      if (input.name !== undefined) productPayload['name'] = input.name;
      if (input.description !== undefined && input.description !== null) {
        productPayload['description'] = input.description;
      }
      if (input.status !== undefined) productPayload['status'] = input.status;

      if (Object.keys(productPayload).length > 1) {
        response = await apiClient.patch(
          `/catalog/products/${encodeURIComponent(productId)}`,
          productPayload,
          { schema: CanonicalProductMutationResponseSchema, auth: 'required' },
        );
      }

      for (const variant of input.variants ?? []) {
        const variantPayload: Record<string, unknown> = { reason: input.reason };
        if (variant.name !== undefined) variantPayload['name'] = variant.name;
        if (variant.price !== undefined) variantPayload['price'] = variant.price;
        response = await apiClient.patch(
          `/catalog/variants/${encodeURIComponent(variant.id)}`,
          variantPayload,
          { schema: CanonicalProductMutationResponseSchema, auth: 'required' },
        );
      }

      if (!response) {
        throw new Error('At least one change is required');
      }
      return TenantProductUpdateResponseSchema.parse(toMerchantMutationResponse(response));
    },
    onSuccess: async () => {
      await invalidateCatalogQueries(queryClient, productId);
    },
  });
}

/** Creates one additional sellable variant for an existing product. */
export function useMerchantVariantCreateMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      sku: string;
      name: string;
      price: number | null;
      openingStock: number | null;
      reason: string;
    }) => {
      const response = await apiClient.post(
        '/catalog/variants',
        {
          productId,
          sku: input.sku,
          name: input.name,
          price: input.price ?? undefined,
          openingStock: input.openingStock ?? undefined,
          reason: input.reason,
        },
        { schema: CanonicalProductMutationResponseSchema, auth: 'required' },
      );
      return TenantProductUpdateResponseSchema.parse(toMerchantMutationResponse(response));
    },
    onSuccess: async () => {
      await invalidateCatalogQueries(queryClient, productId);
    },
  });
}
