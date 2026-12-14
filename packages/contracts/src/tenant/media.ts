import { z } from 'zod';

/**
 * Tenant product media contracts (Domain G2).
 *
 * @remarks
 * Binary objects never pass through the catalog API: clients upload directly
 * to the storage backend using the single-use upload intent, then confirm.
 * Confirm-time verification compares the stored object against declared
 * metadata so clients cannot mislabel size or type.
 */

/** Media kinds supported in v1. */
export const TenantMediaKindSchema = z.enum(['image', 'video']);
export type TenantMediaKind = z.infer<typeof TenantMediaKindSchema>;

/** Allowed content types per kind (blueprint §5). */
export const TENANT_MEDIA_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const TENANT_MEDIA_VIDEO_TYPES = ['video/mp4'] as const;
export const TENANT_MEDIA_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const TENANT_MEDIA_VIDEO_MAX_BYTES = 100 * 1024 * 1024;
export const TENANT_MEDIA_MAX_IMAGES_PER_PRODUCT = 10;
export const TENANT_MEDIA_MAX_VIDEOS_PER_PRODUCT = 2;

/** Upload intent request: declared file metadata. */
export const TenantMediaUploadIntentInputSchema = z.object({
  kind: TenantMediaKindSchema,
  contentType: z.string().trim().min(3).max(100),
  byteSize: z.number().int().positive(),
});
export type TenantMediaUploadIntentInput = z.infer<typeof TenantMediaUploadIntentInputSchema>;

/** Upload intent response: single-use direct-upload target. */
export const TenantMediaUploadIntentResponseSchema = z.object({
  assetId: z.string().min(1),
  uploadUrl: z.string().min(1),
  uploadMethod: z.literal('PUT'),
  uploadHeaders: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
  correlationReference: z.string().min(1),
});
export type TenantMediaUploadIntentResponse = z.infer<typeof TenantMediaUploadIntentResponseSchema>;

/** Upload completion request. Alt text is required for images (accessibility). */
export const TenantMediaCompleteInputSchema = z.object({
  altText: z.string().trim().min(1).max(300).optional(),
});
export type TenantMediaCompleteInput = z.infer<typeof TenantMediaCompleteInputSchema>;

/** One media asset as exposed to tenants. */
export const TenantMediaAssetSchema = z.object({
  id: z.string().min(1),
  kind: TenantMediaKindSchema,
  status: z.enum(['pending_upload', 'active', 'deleted']),
  contentType: z.string().min(1),
  byteSize: z.string(),
  altText: z.string().nullable(),
  widthPx: z.number().int().nullable(),
  heightPx: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
  /** Read URL for active assets; null while pending or deleted. */
  url: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type TenantMediaAsset = z.infer<typeof TenantMediaAssetSchema>;

/** Product media association entry embedded in product detail. */
export const TenantProductMediaEntrySchema = z.object({
  id: z.string().min(1),
  position: z.number().int().nonnegative(),
  altText: z.string().nullable(),
  asset: TenantMediaAssetSchema,
});
export type TenantProductMediaEntry = z.infer<typeof TenantProductMediaEntrySchema>;

/** Attach media to a product. */
export const TenantProductMediaAttachInputSchema = z.object({
  mediaAssetId: z.string().min(1),
  position: z.number().int().min(0).max(99).optional(),
  altText: z.string().trim().min(1).max(300).optional(),
  reason: z.string().trim().min(10).max(500),
});
export type TenantProductMediaAttachInput = z.infer<typeof TenantProductMediaAttachInputSchema>;

/** Reorder or re-label one association. */
export const TenantProductMediaUpdateInputSchema = z
  .object({
    position: z.number().int().min(0).max(99).optional(),
    altText: z.string().trim().min(1).max(300).nullable().optional(),
    reason: z.string().trim().min(10).max(500),
  })
  .refine((input) => input.position !== undefined || input.altText !== undefined, {
    message: 'At least one change is required',
  });
export type TenantProductMediaUpdateInput = z.infer<typeof TenantProductMediaUpdateInputSchema>;

/** Detach media from a product. */
export const TenantProductMediaDetachInputSchema = z.object({
  reason: z.string().trim().min(10).max(500),
});
export type TenantProductMediaDetachInput = z.infer<typeof TenantProductMediaDetachInputSchema>;

/** Generic governed media mutation outcome. */
export const TenantMediaMutationResponseSchema = z.object({
  auditReference: z.string().min(1),
  correlationReference: z.string().min(1),
});
export type TenantMediaMutationResponse = z.infer<typeof TenantMediaMutationResponseSchema>;
