import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { RequestContext } from '@spareparts/contracts';

import { AuthGuard } from '../../../auth/guards/auth.guard';
import { ScopesGuard } from '../../../auth/guards/scopes.guard';
import { Scopes } from '../../../auth/decorators/scopes.decorator';
import { PermissionsGuard } from '../../../auth/guards/permissions.guard';
import { ActiveTenantGuard } from '../../../auth/guards/active-tenant.guard';
import { RequiresPermission } from '../../../auth/decorators/requires-permission.decorator';
import { CurrentRequest } from '../../../http/decorators/tenant-context.decorator';
import type { AuthContext } from '../../../prisma/auth-context.extension';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuthContextManager } from '../../../prisma/auth-context.extension';

import { TenantMediaService } from './tenant-media.service';
import {
  FilesystemMediaStorage,
  verifyUploadToken,
  createReadStream,
  createWriteStream,
  pipeline,
} from './media-storage';
import {
  TenantMediaUploadIntentInputSchema,
  TenantMediaCompleteInputSchema,
  TenantProductMediaAttachInputSchema,
  TenantProductMediaUpdateInputSchema,
  TenantProductMediaDetachInputSchema,
} from '../tenant-catalog.validation';

function requireAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth) {
    throw new Error('Authentication context is required');
  }
  return request.auth;
}

/**
 * Authenticated tenant media management (Domain G2).
 *
 * @remarks Upload intents and product associations require catalog action
 * permission; binary transfer happens through the separate token-authorized
 * transfer controller.
 */
@Controller('catalog')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
export class TenantMediaController {
  constructor(private readonly mediaService: TenantMediaService) {}

  @Post('media/upload-intents')
  @Scopes('tenant')
  @RequiresPermission('act:catalog')
  async createUploadIntent(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() requestContext: RequestContext,
  ) {
    return await this.mediaService.createUploadIntent(
      TenantMediaUploadIntentInputSchema.parse(body),
      requireAuth(request),
      requestContext.correlationId,
    );
  }

  @Post('media/:assetId/complete')
  @Scopes('tenant')
  @RequiresPermission('act:catalog')
  async completeUpload(
    @Param('assetId') assetId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.mediaService.completeUpload(
      assetId,
      TenantMediaCompleteInputSchema.parse(body ?? {}),
      requireAuth(request),
    );
  }

  @Post('products/:productId/media')
  @Scopes('tenant')
  @RequiresPermission('act:catalog')
  async attachMedia(
    @Param('productId') productId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() requestContext: RequestContext,
  ) {
    await this.mediaService.attachToProduct(
      productId,
      TenantProductMediaAttachInputSchema.parse(body),
      requireAuth(request),
    );
    return {
      auditReference: requestContext.correlationId,
      correlationReference: requestContext.correlationId,
    };
  }

  @Patch('products/:productId/media/:productMediaId')
  @Scopes('tenant')
  @RequiresPermission('act:catalog')
  async updateMedia(
    @Param('productId') productId: string,
    @Param('productMediaId') productMediaId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() requestContext: RequestContext,
  ) {
    await this.mediaService.updateProductMedia(
      productId,
      productMediaId,
      TenantProductMediaUpdateInputSchema.parse(body),
      requireAuth(request),
    );
    return {
      auditReference: requestContext.correlationId,
      correlationReference: requestContext.correlationId,
    };
  }

  @Delete('products/:productId/media/:productMediaId')
  @Scopes('tenant')
  @RequiresPermission('act:catalog')
  async detachMedia(
    @Param('productId') productId: string,
    @Param('productMediaId') productMediaId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() requestContext: RequestContext,
  ) {
    TenantProductMediaDetachInputSchema.parse(body ?? {});
    await this.mediaService.detachProductMedia(productId, productMediaId, requireAuth(request));
    return {
      auditReference: requestContext.correlationId,
      correlationReference: requestContext.correlationId,
    };
  }
}

/**
 * Token-authorized media transfer endpoints (Domain G2 §4).
 *
 * @remarks
 * These routes implement the filesystem dev adapter's half of the presigned
 * URL contract: the HMAC-signed upload URL is itself the authorization,
 * exactly as an S3 presigned URL would be. File serving is public-read
 * because published catalog media is public and object keys are unguessable
 * capability identifiers — the same posture as public object storage.
 * When the S3 adapter is active these endpoints are inert: uploads and reads
 * go direct to object storage and never appear here.
 */
@Controller('catalog')
export class TenantMediaTransferController {
  constructor(
    private readonly mediaService: TenantMediaService,
    private readonly prisma: PrismaService,
  ) {}

  @Put('media-upload/*key')
  async receiveUpload(
    @Req() request: Request,
    @Res() response: Response,
    @Query('token') token: string,
    @Query('size') sizeParam: string,
    @Query('expires') expiresParam: string,
  ): Promise<void> {
    const storage = this.mediaService.storageAdapter;
    if (!(storage instanceof FilesystemMediaStorage)) {
      throw new NotFoundException();
    }
    const rawKey = (request.params as Record<string, unknown>)['key'];
    const key = Array.isArray(rawKey) ? rawKey.join('/') : ((rawKey as string) ?? '');
    const byteSize = Number.parseInt(sizeParam ?? '', 10);
    const expiresAt = Number.parseInt(expiresParam ?? '', 10);
    const secret = process.env.MEDIA_UPLOAD_SECRET ?? 'dev-only-media-upload-secret';

    if (!key || !Number.isFinite(byteSize) || !Number.isFinite(expiresAt) || !token) {
      throw new BadRequestException('Malformed upload target');
    }
    if (Date.now() > expiresAt) {
      throw new BadRequestException('Upload URL has expired. Restart the upload.');
    }
    if (!verifyUploadToken(secret, key, byteSize, expiresAt, token)) {
      throw new BadRequestException('Upload URL is invalid');
    }

    // Immutable-evidence guard: once an object has fully arrived (size >=
    // the signed declaration), no signed URL — including reissued resume
    // URLs for the same key — may rewrite it. Completion requires full-size
    // bytes first, so this posture makes activated evidence unoverwriteable
    // while still permitting a fresh transfer over a truncated partial
    // object from an interrupted earlier attempt.
    const existing = await storage.verifyObject(key).catch(() => ({ exists: false, byteSize: 0 }));
    if (existing.exists && existing.byteSize >= byteSize) {
      throw new ConflictException(
        'The upload target is already complete. Finish or restart the document instead of re-transferring.',
      );
    }

    await storage.ensureDirectory(key);
    const filePath = storage.pathFor(key);
    let received = 0;
    request.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (received > byteSize + 1024) {
        request.destroy(new Error('Upload exceeds the declared size'));
      }
    });
    await pipeline(request, createWriteStream(filePath));
    response.status(200).json({ ok: true });
  }

  @Get('media-files/*key')
  async serveFile(@Req() request: Request, @Res() response: Response): Promise<void> {
    const storage = this.mediaService.storageAdapter;
    if (!(storage instanceof FilesystemMediaStorage)) {
      throw new NotFoundException();
    }
    const rawKey = (request.params as Record<string, unknown>)['key'];
    const key = Array.isArray(rawKey) ? rawKey.join('/') : ((rawKey as string) ?? '');
    if (!key) throw new NotFoundException();

    // Serve only active assets under the public-read capability posture
    // (Domain G2 §4.4): unguessable object keys are the read capability,
    // mirroring public-read published products.
    const asset = await AuthContextManager.withContext({ isPublicRead: true }, async () => {
      return await this.prisma.db.mediaAsset.findFirst({
        where: { objectKey: key, status: 'active' },
        select: { contentType: true, byteSize: true },
      });
    });
    if (!asset) throw new NotFoundException();

    // A missing object must never take down the process: stream errors are
    // asynchronous, so the try/catch alone cannot contain them.
    const stream = createReadStream(storage.pathFor(key));
    stream.on('error', () => {
      if (!response.headersSent) {
        response
          .status(404)
          .json({ ok: false, error: { code: 'NOT_FOUND', message: 'Media not found' } });
      } else {
        response.destroy();
      }
    });
    stream.on('open', () => {
      response.setHeader('content-type', asset.contentType);
      response.setHeader('content-length', asset.byteSize.toString());
      response.setHeader('cache-control', 'public, max-age=31536000, immutable');
      stream.pipe(response);
    });
  }
}
