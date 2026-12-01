/**
 * Tenant product media upload and association composition (Domain G2).
 *
 * @remarks
 * - **Authority:** validated `/tenant/catalog` media endpoints only.
 * - **Invariants:** binaries upload direct-to-storage using single-use
 *   intents; the API never proxies file bytes. Alt text is required for
 *   images at confirm time.
 */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  TenantMediaUploadIntentResponseSchema,
  TenantMediaMutationResponseSchema,
  TENANT_MEDIA_IMAGE_MAX_BYTES,
  TENANT_MEDIA_VIDEO_MAX_BYTES,
} from '@spareparts/contracts/tenant';

import { z } from 'zod';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';

export type {
  TenantMediaAsset as MerchantMediaAsset,
  TenantProductMediaEntry as MerchantProductMediaEntry,
} from '@spareparts/contracts/tenant';

export const MERCHANT_MEDIA_LIMITS = {
  imageTypes: ['image/jpeg', 'image/png', 'image/webp'],
  videoTypes: ['video/mp4'],
  imageMaxBytes: TENANT_MEDIA_IMAGE_MAX_BYTES,
  videoMaxBytes: TENANT_MEDIA_VIDEO_MAX_BYTES,
} as const;

/** Outcome steps of the upload pipeline, surfaced for progress display. */
export type MerchantMediaUploadPhase =
  | 'preparing'
  | 'uploading'
  | 'confirming'
  | 'attaching';

export interface MerchantMediaUploadInput {
  file: File;
  altText: string;
  reason: string;
  onPhaseChange?: (phase: MerchantMediaUploadPhase) => void;
}

/**
 * Runs the full media upload pipeline for one file:
 * intent → direct upload → confirm → attach to product.
 */
export function useMerchantMediaUploadMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ file, altText, reason, onPhaseChange }: MerchantMediaUploadInput) => {
      const kind = file.type.startsWith('video/') ? 'video' : 'image';

      onPhaseChange?.('preparing');
      const intent = await apiClient.post(
        '/tenant/catalog/media/upload-intents',
        { kind, contentType: file.type, byteSize: file.size },
        { schema: TenantMediaUploadIntentResponseSchema, auth: 'required' },
      );

      onPhaseChange?.('uploading');
      const uploadResponse = await fetch(intent.uploadUrl, {
        method: intent.uploadMethod,
        headers: intent.uploadHeaders,
        body: file,
      });
      if (!uploadResponse.ok) {
        throw new Error('The file upload to storage failed');
      }

      onPhaseChange?.('confirming');
      await apiClient.post(
        `/tenant/catalog/media/${encodeURIComponent(intent.assetId)}/complete`,
        { altText: altText || undefined },
        { auth: 'required', schema: z.object({ assetId: z.string() }) },
      );

      onPhaseChange?.('attaching');
      return await apiClient.post(
        `/tenant/catalog/products/${encodeURIComponent(productId)}/media`,
        { mediaAssetId: intent.assetId, altText: altText || undefined, reason },
        { schema: TenantMediaMutationResponseSchema, auth: 'required' },
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: merchantQueryKeys.product(productId) });
    },
  });
}

/** Reorder or re-label one media association. */
export function useMerchantMediaUpdateMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      productMediaId: string;
      position?: number;
      altText?: string | null;
      reason: string;
    }) =>
      apiClient.patch(
        `/tenant/catalog/products/${encodeURIComponent(productId)}/media/${encodeURIComponent(input.productMediaId)}`,
        { position: input.position, altText: input.altText, reason: input.reason },
        { schema: TenantMediaMutationResponseSchema, auth: 'required' },
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: merchantQueryKeys.product(productId) });
    },
  });
}

/** Detach one media association from the product. */
export function useMerchantMediaDetachMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { productMediaId: string; reason: string }) =>
      apiClient.delete(
        `/tenant/catalog/products/${encodeURIComponent(productId)}/media/${encodeURIComponent(input.productMediaId)}`,
        { auth: 'required', schema: TenantMediaMutationResponseSchema, body: { reason: input.reason } },
      ) as Promise<z.infer<typeof TenantMediaMutationResponseSchema>>,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: merchantQueryKeys.product(productId) });
    },
  });
}
