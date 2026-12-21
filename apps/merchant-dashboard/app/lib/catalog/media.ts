/**
 * Tenant product media upload and association composition (Domain G2).
 *
 * @remarks
 * - **Authority:** validated `/catalog` media endpoints only.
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
  TENANT_MEDIA_MAX_IMAGES_PER_PRODUCT,
  TENANT_MEDIA_MAX_VIDEOS_PER_PRODUCT,
} from '@spareparts/contracts/tenant';
import { uploadFileWithProgress } from '@spareparts/ui/lib/upload-transfer';
import type { UploadPipelineCallbacks, UploadQueueItem } from '@spareparts/ui/lib/upload-queue';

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

/** Per-file metadata carried through the upload queue. */
export interface MerchantMediaUploadMeta {
  altText: string;
  reason: string;
  /**
   * Intended gallery position assigned in selection order at batch confirm
   * time. Without it, positions follow attach completion order, which is
   * nondeterministic under concurrent transfers and scrambles the user's
   * chosen ordering.
   */
  position?: number;
}

export interface MerchantMediaUploadReceipt {
  auditReference?: string;
  correlationReference?: string;
}

/**
 * Validates one picked file against the media kind allowlists and caps.
 *
 * @returns a human-readable rejection reason, or null when acceptable.
 */
export function describeMerchantMediaFileRejection(file: File): string | null {
  const isVideo = file.type.startsWith('video/');
  const isImage = file.type.startsWith('image/');
  if (!isVideo && !isImage) {
    return `${file.name} is not an image or video file.`;
  }
  const allowed = isVideo ? MERCHANT_MEDIA_LIMITS.videoTypes : MERCHANT_MEDIA_LIMITS.imageTypes;
  if (!(allowed as readonly string[]).includes(file.type)) {
    return isVideo
      ? `${file.name} is not an MP4 video.`
      : `${file.name} is not a JPEG, PNG, or WebP image.`;
  }
  const cap = isVideo ? MERCHANT_MEDIA_LIMITS.videoMaxBytes : MERCHANT_MEDIA_LIMITS.imageMaxBytes;
  if (file.size > cap) {
    const mb = Math.round(cap / (1024 * 1024));
    return `${file.name} is larger than ${mb} MB.`;
  }
  return null;
}

/**
 * Runs the direct-to-storage pipeline for one queued file:
 * intent → byte transfer with progress → confirm → attach to product.
 *
 * @remarks This is the queue `execute` surface: the queue owns ordering,
 * concurrency and cancellation while this function owns the media contract.
 * Alt text and the governance reason travel in the item metadata because
 * every file carries its own accessible label into the batch.
 */
export async function runMerchantMediaUploadPipeline(input: {
  productId: string;
  item: UploadQueueItem<File>;
  callbacks: UploadPipelineCallbacks;
}): Promise<MerchantMediaUploadReceipt> {
  const { item, callbacks, productId } = input;
  const meta = item.meta as MerchantMediaUploadMeta;
  const file = item.file;
  const kind = file.type.startsWith('video/') ? 'video' : 'image';

  callbacks.setPhase('preparing');
  const intent = await apiClient.post(
    '/catalog/media/upload-intents',
    { kind, contentType: file.type, byteSize: file.size },
    { schema: TenantMediaUploadIntentResponseSchema, auth: 'required' },
  );
  if (intent.correlationReference) {
    callbacks.setCorrelationReference(intent.correlationReference);
  }

  callbacks.setPhase('uploading');
  await uploadFileWithProgress({
    uploadUrl: intent.uploadUrl,
    uploadMethod: intent.uploadMethod,
    uploadHeaders: intent.uploadHeaders,
    file,
    onProgress: callbacks.setProgress,
    signal: callbacks.signal,
  });

  callbacks.setPhase('confirming');
  await apiClient.post(
    `/catalog/media/${encodeURIComponent(intent.assetId)}/complete`,
    { altText: meta.altText || undefined },
    { auth: 'required', schema: z.object({ assetId: z.string() }) },
  );

  callbacks.setPhase('finalizing');
  return await apiClient.post(
    `/catalog/products/${encodeURIComponent(productId)}/media`,
    {
      mediaAssetId: intent.assetId,
      altText: meta.altText || undefined,
      reason: meta.reason,
      ...(typeof meta.position === 'number' ? { position: meta.position } : {}),
    },
    { schema: TenantMediaMutationResponseSchema, auth: 'required' },
  );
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
        `/catalog/products/${encodeURIComponent(productId)}/media/${encodeURIComponent(input.productMediaId)}`,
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
        `/catalog/products/${encodeURIComponent(productId)}/media/${encodeURIComponent(input.productMediaId)}`,
        {
          auth: 'required',
          schema: TenantMediaMutationResponseSchema,
          body: { reason: input.reason },
        },
      ) as Promise<z.infer<typeof TenantMediaMutationResponseSchema>>,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: merchantQueryKeys.product(productId) });
    },
  });
}
