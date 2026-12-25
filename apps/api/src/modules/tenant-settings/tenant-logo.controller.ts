import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  NotFoundException,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { generateULID } from '@spareparts/contracts';
import {
  TENANT_LOGO_TYPES,
  TENANT_LOGO_MAX_BYTES,
  TenantLogoUploadIntentInputSchema,
  TenantLogoUploadIntentResponseSchema,
  TenantLogoCompleteInputSchema,
  TenantLogoRemoveInputSchema,
  TenantLogoMutationResponseSchema,
} from '@spareparts/contracts/tenant';
import type { RequestContext } from '@spareparts/contracts';

import { RequiresPermission } from '../../auth/decorators/requires-permission.decorator';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { CurrentRequest } from '../../http/decorators/tenant-context.decorator';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { AuthContextManager } from '../../prisma/auth-context.extension';
import { PrismaService } from '../../prisma/prisma.service';
import { createMediaStorage } from '../tenant-catalog/media/media-storage';
import { matchesDeclaredContentType } from './compliance-content-validation';
import { abandonedUploadRetentionMs } from './compliance-upload-retention';

const UPLOAD_INTENT_TTL_SECONDS = 15 * 60;

/**
 * Merchant brand logo lifecycle endpoints.
 *
 * @remarks
 * - **Pipeline:** logos reuse the shared media asset pipeline: single-use
 *   direct-to-storage intents, object verification, and magic-byte format
 *   consistency at the completion boundary. Binary bytes never pass through
 *   the API.
 * - **Singleton semantics:** a tenant has at most one current logo. The
 *   completion transaction atomically activates the new asset, swaps the
 *   tenant reference, and retires the replaced asset, so the brand slot is
 *   never empty mid-replacement and never shows mixed evidence.
 * - **Audit:** every activation and removal writes governed settings audit
 *   evidence with the actor, reason, and correlation identity.
 * - **Read posture:** active media objects are publicly readable through
 *   their unguessable object key, matching published catalog media; brand
 *   assets are public by nature.
 */
@Controller('tenant/settings/logo')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard)
export class TenantLogoController {
  private readonly storage = createMediaStorage();

  constructor(private readonly prisma: PrismaService) {}

  private requireTenant(auth: AuthContext | undefined): asserts auth is AuthContext & {
    tenantId: string;
  } {
    if (!auth || auth.scope !== 'tenant' || !auth.tenantId) {
      throw new ForbiddenException('A tenant authentication context is required');
    }
  }

  /** Declares one logo upload intent. */
  @Post('upload-intents')
  @Scopes('tenant')
  @RequiresPermission('act:settings')
  async createUploadIntent(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    this.requireTenant(request.auth);
    const auth = request.auth;
    const input = TenantLogoUploadIntentInputSchema.parse(body);

    if (!(TENANT_LOGO_TYPES as readonly string[]).includes(input.contentType)) {
      throw new ForbiddenException('Logos must be JPEG, PNG, or WebP images');
    }
    if (input.byteSize > TENANT_LOGO_MAX_BYTES) {
      throw new ForbiddenException('Logos must be 2 MB or smaller');
    }

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as typeof this.prisma.db;

      // Repeated submission of the same file converges on the existing
      // incomplete asset inside the retention window rather than
      // accumulating duplicate intents, mirroring the compliance upload
      // declaration boundary.
      const dedupeCutoff = new Date(Date.now() - abandonedUploadRetentionMs());
      const existing = await tx.mediaAsset.findFirst({
        where: {
          tenantId: auth.tenantId,
          kind: 'logo',
          contentType: input.contentType,
          byteSize: BigInt(input.byteSize),
          status: 'pending_upload',
          deletedAt: null,
          createdAt: { gt: dedupeCutoff },
        },
        orderBy: { createdAt: 'desc' },
      });

      const assetId = existing?.id ?? generateULID();
      const objectKey = existing?.objectKey ?? `tenant/${auth.tenantId}/logo/${assetId}`;

      if (!existing) {
        await tx.mediaAsset.create({
          data: {
            id: assetId,
            tenantId: auth.tenantId,
            kind: 'logo',
            status: 'pending_upload',
            contentType: input.contentType,
            byteSize: BigInt(input.byteSize),
            objectKey,
            createdBy: auth.accountId,
          },
        });
      }

      const prepared = await this.storage.prepareUpload({
        key: objectKey,
        contentType: input.contentType,
        byteSize: input.byteSize,
        expiresInSeconds: UPLOAD_INTENT_TTL_SECONDS,
      });

      return TenantLogoUploadIntentResponseSchema.parse({
        assetId,
        uploadUrl: prepared.uploadUrl,
        uploadMethod: prepared.uploadMethod,
        uploadHeaders: prepared.uploadHeaders,
        expiresAt: prepared.expiresAt.toISOString(),
        correlationReference: context.correlationId,
      });
    });
  }

  /**
   * Activates one uploaded logo as the tenant brand mark.
   *
   * @remarks Retry-safe: repeating completion against the already-active
   * asset returns the current state unchanged. Replacement is atomic: the
   * new asset activates, the tenant reference swaps, and any previously
   * referenced logo asset leaves the active posture in one commit.
   */
  @Post('complete')
  @Scopes('tenant')
  @RequiresPermission('act:settings')
  async completeUpload(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    this.requireTenant(request.auth);
    const auth = request.auth;
    const input = TenantLogoCompleteInputSchema.parse(body);

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as typeof this.prisma.db;
      const asset = await tx.mediaAsset.findFirst({
        where: { id: input.assetId, tenantId: auth.tenantId, kind: 'logo', deletedAt: null },
      });
      if (!asset) throw new NotFoundException('Logo upload not found');

      const tenant = await tx.tenant.findFirstOrThrow({ where: { id: auth.tenantId } });

      if (asset.status === 'active' && tenant.logoMediaAssetId === asset.id) {
        return TenantLogoMutationResponseSchema.parse({
          logoUrl: this.storage.readUrl(asset.objectKey),
          auditReference: null,
          correlationReference: context.correlationId,
        });
      }
      if (asset.status !== 'pending_upload' && asset.status !== 'active') {
        throw new ForbiddenException('This logo upload can no longer be completed');
      }

      const stored = await this.storage.verifyObject(asset.objectKey);
      if (!stored.exists) {
        throw new ForbiddenException(
          'The file has not reached storage yet. Finish the upload, then confirm.',
        );
      }
      if (stored.byteSize !== Number(asset.byteSize)) {
        throw new ForbiddenException(
          'The uploaded file is incomplete or does not match the declared upload. Restart the upload.',
        );
      }
      if (!(await matchesDeclaredContentType(this.storage, asset.objectKey, asset.contentType))) {
        throw new ForbiddenException(
          'The uploaded file content does not match its declared format. Upload a valid image.',
        );
      }

      const previousAssetId = tenant.logoMediaAssetId;
      await tx.mediaAsset.update({
        where: { id: asset.id },
        data: { status: 'active' },
      });
      await tx.tenant.update({
        where: { id: auth.tenantId },
        data: { logoMediaAssetId: asset.id },
      });
      // Every other active logo asset of this tenant leaves the active
      // posture in the same commit — including the referenced predecessor
      // and any unreferenced active asset a concurrent completion may have
      // left behind. Object bytes remain for audit durability but retired
      // assets no longer serve as brand evidence.
      await tx.mediaAsset.updateMany({
        where: {
          tenantId: auth.tenantId,
          kind: 'logo',
          status: 'active',
          id: { not: asset.id },
        },
        data: { status: 'deleted', deletedAt: new Date() },
      });

      const auditId = generateULID();
      await tx.tenantSettingsAudit.create({
        data: {
          id: auditId,
          tenantId: auth.tenantId,
          intent: 'tenant_logo_update',
          changedKeys: ['logoMediaAssetId'],
          beforeValues: { logoMediaAssetId: previousAssetId },
          afterValues: { logoMediaAssetId: asset.id },
          outcome: 'success',
          actorAccountId: auth.accountId,
          actorType: 'tenant',
          reason: input.reason,
          correlationId: context.correlationId,
        },
      });

      return TenantLogoMutationResponseSchema.parse({
        logoUrl: this.storage.readUrl(asset.objectKey),
        auditReference: auditId,
        correlationReference: context.correlationId,
      });
    });
  }

  /** Removes the current logo, restoring the initials fallback. */
  @Delete()
  @Scopes('tenant')
  @RequiresPermission('act:settings')
  async removeLogo(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    this.requireTenant(request.auth);
    const auth = request.auth;
    const input = TenantLogoRemoveInputSchema.parse(body ?? {});

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as typeof this.prisma.db;
      const tenant = await tx.tenant.findFirstOrThrow({ where: { id: auth.tenantId } });
      if (!tenant.logoMediaAssetId) {
        throw new NotFoundException('No logo is currently set');
      }

      const previousAssetId = tenant.logoMediaAssetId;
      await tx.tenant.update({
        where: { id: auth.tenantId },
        data: { logoMediaAssetId: null },
      });
      await tx.mediaAsset.updateMany({
        where: { id: previousAssetId, tenantId: auth.tenantId },
        data: { status: 'deleted', deletedAt: new Date() },
      });

      const auditId = generateULID();
      await tx.tenantSettingsAudit.create({
        data: {
          id: auditId,
          tenantId: auth.tenantId,
          intent: 'tenant_logo_update',
          changedKeys: ['logoMediaAssetId'],
          beforeValues: { logoMediaAssetId: previousAssetId },
          afterValues: { logoMediaAssetId: null },
          outcome: 'success',
          actorAccountId: auth.accountId,
          actorType: 'tenant',
          reason: input.reason,
          correlationId: context.correlationId,
        },
      });

      return TenantLogoMutationResponseSchema.parse({
        logoUrl: null,
        auditReference: auditId,
        correlationReference: context.correlationId,
      });
    });
  }
}
