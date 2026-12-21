import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { generateULID } from '@spareparts/contracts';
import {
  TENANT_MEDIA_IMAGE_MAX_BYTES,
  TENANT_MEDIA_IMAGE_TYPES,
  TENANT_MEDIA_MAX_IMAGES_PER_PRODUCT,
  TENANT_MEDIA_MAX_VIDEOS_PER_PRODUCT,
  TENANT_MEDIA_VIDEO_MAX_BYTES,
  TENANT_MEDIA_VIDEO_TYPES,
  TenantMediaUploadIntentResponseSchema,
} from '@spareparts/contracts';
import type {
  TenantMediaUploadIntentInput,
  TenantMediaUploadIntentResponse,
  TenantMediaCompleteInput,
  TenantProductMediaAttachInput,
  TenantProductMediaUpdateInput,
  TenantProductMediaEntry,
} from '@spareparts/contracts';

import { PrismaService } from '../../../prisma/prisma.service';
import type { AuthContext } from '../../../prisma/auth-context.extension';

import { createMediaStorage, type MediaStorage } from './media-storage';
import { AuthContextManager } from '../../../prisma/auth-context.extension';

const UPLOAD_INTENT_TTL_SECONDS = 15 * 60;

/**
 * Tenant product media boundary (Domain G2).
 *
 * @remarks
 * Upload intents validate declared metadata against the blueprint caps;
 * completion verifies the stored object so mislabeled uploads fail. Every
 * association mutation is tenant-scoped by RLS and ends in correlation
 * references for support traceability.
 */
@Injectable()
export class TenantMediaService {
  private readonly storage: MediaStorage;

  constructor(private readonly prisma: PrismaService) {
    this.storage = createMediaStorage();
  }

  private requireTenant(auth: AuthContext): string {
    if (auth.scope !== 'tenant' || !auth.tenantId) {
      throw new NotFoundException('Media not found');
    }
    return auth.tenantId;
  }

  /**
   * Declares an upload intent and returns the single-use direct-upload target.
   */
  async createUploadIntent(
    input: TenantMediaUploadIntentInput,
    auth: AuthContext,
    correlationId: string,
  ): Promise<TenantMediaUploadIntentResponse> {
    const tenantId = this.requireTenant(auth);

    const allowedTypes =
      input.kind === 'image' ? TENANT_MEDIA_IMAGE_TYPES : TENANT_MEDIA_VIDEO_TYPES;
    if (!(allowedTypes as readonly string[]).includes(input.contentType)) {
      throw new UnprocessableEntityException(
        input.kind === 'image' ? 'Images must be JPEG, PNG, or WebP' : 'Videos must be MP4',
      );
    }
    const maxBytes =
      input.kind === 'image' ? TENANT_MEDIA_IMAGE_MAX_BYTES : TENANT_MEDIA_VIDEO_MAX_BYTES;
    if (input.byteSize > maxBytes) {
      throw new UnprocessableEntityException(
        input.kind === 'image'
          ? 'Images must be 10 MB or smaller'
          : 'Videos must be 100 MB or smaller',
      );
    }

    const assetId = generateULID();
    const objectKey = `tenant/${tenantId}/${assetId}`;

    await this.prisma.db.mediaAsset.create({
      data: {
        id: assetId,
        tenantId,
        kind: input.kind,
        status: 'pending_upload',
        contentType: input.contentType,
        byteSize: BigInt(input.byteSize),
        objectKey,
        createdBy: auth.accountId,
      },
    });

    const prepared = await this.storage.prepareUpload({
      key: objectKey,
      contentType: input.contentType,
      byteSize: input.byteSize,
      expiresInSeconds: UPLOAD_INTENT_TTL_SECONDS,
    });

    return TenantMediaUploadIntentResponseSchema.parse({
      assetId,
      uploadUrl: prepared.uploadUrl,
      uploadMethod: prepared.uploadMethod,
      uploadHeaders: prepared.uploadHeaders,
      expiresAt: prepared.expiresAt.toISOString(),
      correlationReference: correlationId,
    });
  }

  /**
   * Verifies the stored object and activates the asset.
   *
   * @remarks Size is verified against the declaration; alt text is required
   * for images at this point per the blueprint's accessibility rule.
   */
  async completeUpload(
    assetId: string,
    input: TenantMediaCompleteInput,
    auth: AuthContext,
  ): Promise<{ assetId: string }> {
    const tenantId = this.requireTenant(auth);
    const asset = await this.prisma.db.mediaAsset.findFirst({
      where: { id: assetId, tenantId },
    });
    if (!asset) {
      throw new NotFoundException('Media not found');
    }
    if (asset.status === 'active') {
      return { assetId };
    }
    if (asset.status !== 'pending_upload') {
      throw new UnprocessableEntityException('This media asset is no longer usable');
    }
    if (asset.kind === 'image' && !input.altText?.trim()) {
      throw new UnprocessableEntityException(
        'Alt text is required for images so the catalog stays accessible',
      );
    }

    const verified = await this.storage.verifyObject(asset.objectKey);
    if (!verified.exists) {
      throw new UnprocessableEntityException(
        'The file has not reached storage yet. Finish the upload, then confirm.',
      );
    }
    if (verified.byteSize !== Number(asset.byteSize)) {
      throw new UnprocessableEntityException(
        'The uploaded file size does not match the declared upload. Restart the upload.',
      );
    }

    await this.prisma.db.mediaAsset.update({
      where: { id: asset.id },
      data: {
        status: 'active',
        altText: input.altText?.trim() || null,
      },
    });
    return { assetId };
  }

  /**
   * Attaches an active asset to a product with display ordering.
   */
  async attachToProduct(
    productId: string,
    input: TenantProductMediaAttachInput,
    auth: AuthContext,
  ): Promise<void> {
    const tenantId = this.requireTenant(auth);
    await this.prisma.db.$transaction(async (tx) => {
      // Serialize concurrent attaches for this product: positions are
      // assigned from the rows visible inside the transaction, so two
      // parallel attaches (multi-file batch upload) would otherwise read
      // the same positions and collide on the (product, position) unique
      // constraint. Locking the product row makes the second attach wait
      // for the first to commit before positions are computed.
      await tx.$queryRaw`
        SELECT id FROM "Product"
        WHERE id = ${productId} AND "tenantId" = ${tenantId}
        FOR UPDATE
      `;
      const product = await tx.product.findFirst({
        where: { id: productId, tenantId },
        select: { id: true },
      });
      if (!product) throw new NotFoundException('Product not found');

      const asset = await tx.mediaAsset.findFirst({
        where: { id: input.mediaAssetId, tenantId },
      });
      if (!asset || asset.status !== 'active') {
        throw new UnprocessableEntityException('Only completed media uploads can be attached');
      }

      const existing = await tx.productMedia.findMany({
        where: { productId, tenantId },
        include: { mediaAsset: { select: { kind: true } } },
      });
      const kindCount = existing.filter((entry) => entry.mediaAsset.kind === asset.kind).length;
      const cap =
        asset.kind === 'image'
          ? TENANT_MEDIA_MAX_IMAGES_PER_PRODUCT
          : TENANT_MEDIA_MAX_VIDEOS_PER_PRODUCT;
      if (kindCount >= cap) {
        throw new UnprocessableEntityException(
          asset.kind === 'image'
            ? `A product can have at most ${cap} images`
            : `A product can have at most ${cap} videos`,
        );
      }

      const requested = input.position;
      const taken = new Set(existing.map((entry) => entry.position));
      let position = requested ?? 0;
      if (requested === undefined || taken.has(requested)) {
        position = 0;
        while (taken.has(position)) position += 1;
      }

      await tx.productMedia.create({
        data: {
          id: generateULID(),
          tenantId,
          productId,
          mediaAssetId: asset.id,
          position,
          altText: input.altText ?? null,
        },
      });
    });
  }

  /**
   * Reorders or re-labels one association. Position conflicts swap entries.
   */
  async updateProductMedia(
    productId: string,
    productMediaId: string,
    input: TenantProductMediaUpdateInput,
    auth: AuthContext,
  ): Promise<void> {
    const tenantId = this.requireTenant(auth);
    await this.prisma.db.$transaction(async (tx) => {
      const entry = await tx.productMedia.findFirst({
        where: { id: productMediaId, productId, tenantId },
      });
      if (!entry) throw new NotFoundException('Media entry not found');

      if (input.position !== undefined && input.position !== entry.position) {
        const occupant = await tx.productMedia.findFirst({
          where: { productId, tenantId, position: input.position, id: { not: entry.id } },
        });
        if (occupant) {
          // Swap within the transaction using a temporary free position.
          const positions = await tx.productMedia.findMany({
            where: { productId, tenantId },
            select: { position: true },
          });
          const used = new Set(positions.map((row) => row.position));
          let free = 0;
          while (used.has(free)) free += 1;
          await tx.productMedia.update({
            where: { id: occupant.id },
            data: { position: free + 1000 },
          });
          await tx.productMedia.update({
            where: { id: entry.id },
            data: {
              position: input.position,
              ...(input.altText !== undefined ? { altText: input.altText } : {}),
            },
          });
          await tx.productMedia.update({
            where: { id: occupant.id },
            data: { position: entry.position },
          });
          return;
        }
      }

      await tx.productMedia.update({
        where: { id: entry.id },
        data: {
          ...(input.position !== undefined ? { position: input.position } : {}),
          ...(input.altText !== undefined ? { altText: input.altText } : {}),
        },
      });
    });
  }

  /**
   * Detaches media from a product. The asset itself is retained.
   */
  async detachProductMedia(
    productId: string,
    productMediaId: string,
    auth: AuthContext,
  ): Promise<void> {
    const tenantId = this.requireTenant(auth);
    const entry = await this.prisma.db.productMedia.findFirst({
      where: { id: productMediaId, productId, tenantId },
      select: { id: true },
    });
    if (!entry) throw new NotFoundException('Media entry not found');
    await this.prisma.db.productMedia.delete({ where: { id: entry.id } });
  }

  /**
   * Resolves the ordered media list for one product detail response.
   */
  async listForProduct(productId: string, tenantId: string): Promise<TenantProductMediaEntry[]> {
    const rows = await this.prisma.db.productMedia.findMany({
      where: { productId, tenantId },
      orderBy: { position: 'asc' },
      include: { mediaAsset: true },
    });
    return rows.map((row) => ({
      id: row.id,
      position: row.position,
      altText: row.altText,
      asset: {
        id: row.mediaAsset.id,
        kind: row.mediaAsset.kind === 'video' ? ('video' as const) : ('image' as const),
        status: row.mediaAsset.status as 'pending_upload' | 'active' | 'deleted',
        contentType: row.mediaAsset.contentType,
        byteSize: row.mediaAsset.byteSize.toString(),
        altText: row.mediaAsset.altText,
        widthPx: row.mediaAsset.widthPx,
        heightPx: row.mediaAsset.heightPx,
        durationMs: row.mediaAsset.durationMs,
        url:
          row.mediaAsset.status === 'active'
            ? this.storage.readUrl(row.mediaAsset.objectKey)
            : null,
        createdAt: row.mediaAsset.createdAt.toISOString(),
      },
    }));
  }

  /**
   * Batch-loads active image media for many products in one query, grouped
   * by product and ordered by position.
   *
   * @remarks
   * Used by public catalog projections where a page spans tenants. Only
   * active images are returned; the object key itself is the read capability
   * per the public-serving posture, so no tenant filter applies here.
   */
  async listActiveImagesForProducts(
    productIds: string[],
  ): Promise<
    Map<string, { variantId: string | null; position: number; url: string; alt: string }[]>
  > {
    const map = new Map<
      string,
      { variantId: string | null; position: number; url: string; alt: string }[]
    >();
    if (productIds.length === 0) return map;
    // Associations of active media on catalog products are public
    // information under the capability-key posture (Domain G2 §4.4); this
    // read uses the same public-read context as the serving endpoint.
    const rows = await AuthContextManager.withContext({ isPublicRead: true }, async () => {
      return await this.prisma.db.productMedia.findMany({
        where: {
          productId: { in: productIds },
          mediaAsset: { status: 'active', kind: 'image', deletedAt: null },
        },
        orderBy: { position: 'asc' },
        include: { mediaAsset: true },
      });
    });
    for (const row of rows) {
      const entries = map.get(row.productId) ?? [];
      entries.push({
        variantId: row.variantId,
        position: row.position,
        url: this.storage.readUrl(row.mediaAsset.objectKey),
        alt: row.altText ?? row.mediaAsset.altText ?? '',
      });
      map.set(row.productId, entries);
    }
    return map;
  }

  /**
   * Public projection of a product's active media in position order.
   *
   * @remarks
   * Reads under the public-read capability posture (Domain G2 §4.4) and
   * exposes active assets only; pending or deleted media never project.
   */
  async listPublicForProduct(productId: string): Promise<TenantProductMediaEntry[]> {
    const rows = await AuthContextManager.withContext({ isPublicRead: true }, async () => {
      return await this.prisma.db.productMedia.findMany({
        where: {
          productId,
          mediaAsset: { status: 'active', deletedAt: null },
        },
        orderBy: { position: 'asc' },
        include: { mediaAsset: true },
      });
    });
    return rows.map((row) => ({
      id: row.id,
      position: row.position,
      altText: row.altText,
      asset: {
        id: row.mediaAsset.id,
        kind: row.mediaAsset.kind === 'video' ? ('video' as const) : ('image' as const),
        status: row.mediaAsset.status as 'pending_upload' | 'active' | 'deleted',
        contentType: row.mediaAsset.contentType,
        byteSize: row.mediaAsset.byteSize.toString(),
        altText: row.mediaAsset.altText,
        widthPx: row.mediaAsset.widthPx,
        heightPx: row.mediaAsset.heightPx,
        durationMs: row.mediaAsset.durationMs,
        url:
          row.mediaAsset.status === 'active'
            ? this.storage.readUrl(row.mediaAsset.objectKey)
            : null,
        createdAt: row.mediaAsset.createdAt.toISOString(),
      },
    }));
  }

  /** Storage adapter handle for the raw upload/serving endpoints. */
  get storageAdapter(): MediaStorage {
    return this.storage;
  }
}
