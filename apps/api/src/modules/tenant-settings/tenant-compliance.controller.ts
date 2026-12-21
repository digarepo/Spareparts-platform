import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { generateULID } from '@spareparts/contracts';
import {
  TENANT_COMPLIANCE_DOCUMENT_MAX_BYTES,
  TENANT_COMPLIANCE_DOCUMENT_TYPES,
  TenantComplianceCompleteInputSchema,
  TenantComplianceDocumentListResponseSchema,
  TenantComplianceUploadIntentInputSchema,
  TenantComplianceUploadIntentResponseSchema,
} from '@spareparts/contracts';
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
 * Tenant compliance document boundary.
 *
 * @remarks
 * - **Scope:** merchant-uploaded Ethiopian licensing evidence.
 * - **Authority:** uploads use the Domain G2 signed-intent posture; reads are
 *   private, streamed through the API to authorized callers only, and never
 *   use the public product-media capability URLs.
 * - **Invariants:** documents are tenant-scoped by RLS; platform reviewers
 *   read through the admin tenant-detail surface, not this controller.
 */
@Controller('tenant/settings/documents')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard)
export class TenantComplianceController {
  private readonly storage = createMediaStorage();

  constructor(private readonly prisma: PrismaService) {}

  private requireTenant(auth: AuthContext | undefined): asserts auth is AuthContext & {
    tenantId: string;
  } {
    if (!auth || auth.scope !== 'tenant' || !auth.tenantId) {
      throw new ForbiddenException('A tenant authentication context is required');
    }
  }

  /** Declares one compliance document upload intent. */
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
    const input = TenantComplianceUploadIntentInputSchema.parse(body);

    if (!(TENANT_COMPLIANCE_DOCUMENT_TYPES as readonly string[]).includes(input.contentType)) {
      throw new ForbiddenException('Unsupported document content type');
    }
    if (input.byteSize > TENANT_COMPLIANCE_DOCUMENT_MAX_BYTES) {
      throw new ForbiddenException('Documents must be 10 MB or smaller');
    }

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as typeof this.prisma.db;

      // Repeated submission of the same file converges on the existing
      // incomplete row instead of accumulating duplicate intents: an
      // identical declaration inside the retention window IS the same
      // upload. The merchant receives a freshly signed target for the
      // original document, which doubles as the resume mechanism. Identity
      // includes the content digest, so two different documents that merely
      // share a file name and byte size never collapse onto one row.
      const dedupeCutoff = new Date(Date.now() - abandonedUploadRetentionMs());
      const dedupeIdentity = {
        tenantId: auth.tenantId,
        documentType: input.documentType,
        fileName: input.fileName,
        contentType: input.contentType,
        byteSize: BigInt(input.byteSize),
        contentSha256: input.contentSha256,
        status: 'pending_upload',
        deletedAt: null,
      } as const;
      const existing = await tx.tenantComplianceDocument.findFirst({
        where: {
          ...dedupeIdentity,
          createdAt: { gt: dedupeCutoff },
        },
        orderBy: { createdAt: 'desc' },
      });

      let documentId = existing?.id ?? generateULID();
      let objectKey = existing?.objectKey ?? `tenant/${auth.tenantId}/compliance/${documentId}`;

      if (!existing) {
        // Atomic insert-or-converge: the partial unique index admits exactly
        // one incomplete row per declaration. ON CONFLICT DO NOTHING never
        // aborts the transaction (unlike a caught unique violation, which
        // poisons it in PostgreSQL), so concurrent duplicate intents always
        // converge on one row — the winner's insert or the existing row.
        const inserted = await tx.$executeRaw`
          INSERT INTO tenant_compliance_documents
            (id, tenant_id, document_type, status, file_name, content_type, byte_size, content_sha256, object_key, uploaded_by, created_at, updated_at)
          VALUES (
            ${documentId}, ${auth.tenantId}, ${input.documentType}, 'pending_upload',
            ${input.fileName}, ${input.contentType}, ${BigInt(input.byteSize)}, ${input.contentSha256},
            ${objectKey}, ${auth.accountId}, now(), now()
          )
          ON CONFLICT (tenant_id, document_type, file_name, content_type, byte_size, content_sha256)
            WHERE status = 'pending_upload' AND deleted_at IS NULL
          DO NOTHING`;
        if (Number(inserted) === 0) {
          const winner = await tx.tenantComplianceDocument.findFirst({
            where: dedupeIdentity,
            orderBy: { createdAt: 'desc' },
          });
          if (!winner) {
            throw new ForbiddenException(
              'The upload declaration conflicts with an existing document. Retry the upload.',
            );
          }
          documentId = winner.id;
          objectKey = winner.objectKey;
        }
      }

      const prepared = await this.storage.prepareUpload({
        key: objectKey,
        contentType: input.contentType,
        byteSize: input.byteSize,
        expiresInSeconds: UPLOAD_INTENT_TTL_SECONDS,
      });

      return TenantComplianceUploadIntentResponseSchema.parse({
        documentId,
        uploadUrl: prepared.uploadUrl,
        uploadMethod: prepared.uploadMethod,
        uploadHeaders: prepared.uploadHeaders,
        expiresAt: prepared.expiresAt.toISOString(),
        correlationReference: context.correlationId,
      });
    });
  }

  /**
   * Re-signs the upload target for one existing incomplete document.
   *
   * @remarks Resume never creates rows and never duplicates evidence: the
   * merchant finishes the original upload against the original object key,
   * then completes it through the normal completion boundary. Only
   * `pending_upload` rows are resumable; expired signed URLs are refreshed
   * without any document-state change.
   */
  @Post(':documentId/resume')
  @Scopes('tenant')
  @RequiresPermission('act:settings')
  async resumeUpload(
    @Param('documentId') documentId: string,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    this.requireTenant(request.auth);
    const auth = request.auth;

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as typeof this.prisma.db;
      const document = await tx.tenantComplianceDocument.findFirst({
        where: { id: documentId, tenantId: auth.tenantId, deletedAt: null },
      });
      if (!document) throw new NotFoundException('Document not found');
      if (document.status !== 'pending_upload') {
        throw new ForbiddenException('Only incomplete uploads can be resumed');
      }

      const prepared = await this.storage.prepareUpload({
        key: document.objectKey,
        contentType: document.contentType,
        byteSize: Number(document.byteSize),
        expiresInSeconds: UPLOAD_INTENT_TTL_SECONDS,
      });

      return TenantComplianceUploadIntentResponseSchema.parse({
        documentId: document.id,
        uploadUrl: prepared.uploadUrl,
        uploadMethod: prepared.uploadMethod,
        uploadHeaders: prepared.uploadHeaders,
        expiresAt: prepared.expiresAt.toISOString(),
        correlationReference: context.correlationId,
      });
    });
  }

  /** Verifies the stored object and activates the document. */
  @Post(':documentId/complete')
  @Scopes('tenant')
  @RequiresPermission('act:settings')
  async completeUpload(
    @Param('documentId') documentId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    this.requireTenant(request.auth);
    const auth = request.auth;
    const input = TenantComplianceCompleteInputSchema.parse(body ?? {});
    if (input.documentId && input.documentId !== documentId) {
      throw new ForbiddenException('The completion document does not match the upload target');
    }

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as typeof this.prisma.db;
      const document = await tx.tenantComplianceDocument.findFirst({
        where: { id: documentId, tenantId: auth.tenantId, deletedAt: null },
      });
      if (!document) throw new NotFoundException('Document not found');

      // Completion is retry-safe: repeating it against already-active
      // evidence returns the document unchanged instead of failing, because
      // the activation transaction either committed or did not — there is
      // no intermediate state to protect.
      if (document.status === 'active') {
        return {
          document: {
            id: document.id,
            documentType: document.documentType,
            status: document.status,
            fileName: document.fileName,
            contentType: document.contentType,
            byteSize: Number(document.byteSize),
            uploadedBy: document.uploadedBy,
            createdAt: document.createdAt.toISOString(),
          },
          correlationReference: context.correlationId,
        };
      }
      if (document.status !== 'pending_upload') {
        throw new ForbiddenException('This document can no longer be completed');
      }

      const stored = await this.storage.verifyObject(document.objectKey);
      if (!stored.exists) {
        throw new ForbiddenException(
          'The file has not reached storage yet. Finish the upload, then confirm.',
        );
      }
      if (stored.byteSize !== Number(document.byteSize)) {
        throw new ForbiddenException(
          'The uploaded file is incomplete or does not match the declared upload. Restart the upload.',
        );
      }
      if (
        !(await matchesDeclaredContentType(this.storage, document.objectKey, document.contentType))
      ) {
        throw new ForbiddenException(
          'The uploaded file content does not match its declared format. Upload a valid document.',
        );
      }

      if (input.replacesDocumentId) {
        if (input.replacesDocumentId === document.id) {
          throw new ForbiddenException('A document cannot replace itself');
        }
        const replaced = await tx.tenantComplianceDocument.findFirst({
          where: {
            id: input.replacesDocumentId,
            tenantId: auth.tenantId,
            deletedAt: null,
            status: 'active',
          },
        });
        if (!replaced) throw new NotFoundException('The document being replaced was not found');
        if (replaced.documentType !== document.documentType) {
          throw new ForbiddenException('A replacement must have the same document type');
        }
        await tx.tenantComplianceDocument.update({
          where: { id: replaced.id },
          data: { status: 'superseded' },
        });
      }

      const updated = await tx.tenantComplianceDocument.update({
        where: { id: document.id },
        data: { status: 'active' },
      });

      return {
        document: {
          id: updated.id,
          documentType: updated.documentType,
          status: updated.status,
          fileName: updated.fileName,
          contentType: updated.contentType,
          byteSize: Number(updated.byteSize),
          uploadedBy: updated.uploadedBy,
          createdAt: updated.createdAt.toISOString(),
        },
        correlationReference: context.correlationId,
      };
    });
  }

  /** Lists the tenant's own compliance documents. */
  @Get()
  @Scopes('tenant')
  @RequiresPermission('view:settings')
  async listDocuments(@Req() request: Request & { auth?: AuthContext }) {
    this.requireTenant(request.auth);
    const auth = request.auth;

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as typeof this.prisma.db;
      const rows = await tx.tenantComplianceDocument.findMany({
        where: { tenantId: auth.tenantId, deletedAt: null },
        orderBy: [{ createdAt: 'desc' }],
      });
      return TenantComplianceDocumentListResponseSchema.parse({
        documents: rows.map((row) => ({
          id: row.id,
          documentType: row.documentType,
          status: row.status,
          fileName: row.fileName,
          contentType: row.contentType,
          byteSize: Number(row.byteSize),
          uploadedBy: row.uploadedBy,
          createdAt: row.createdAt.toISOString(),
        })),
      });
    });
  }

  /**
   * Soft-deletes one document.
   *
   * @remarks The object bytes remain in storage for audit reaping; the
   * document row is marked deleted and leaves every projection. Replacing an
   * active document uses the completion `replacesDocumentId` path, which
   * supersedes the prior evidence atomically instead.
   */
  @Delete(':documentId')
  @Scopes('tenant')
  @RequiresPermission('act:settings')
  async deleteDocument(
    @Param('documentId') documentId: string,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    this.requireTenant(request.auth);
    const auth = request.auth;

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as typeof this.prisma.db;
      const document = await tx.tenantComplianceDocument.findFirst({
        where: { id: documentId, tenantId: auth.tenantId, deletedAt: null },
      });
      if (!document) throw new NotFoundException('Document not found');

      await tx.tenantComplianceDocument.update({
        where: { id: document.id },
        data: { status: 'deleted', deletedAt: new Date() },
      });
      return { deleted: true, correlationReference: context.correlationId };
    });
  }

  /**
   * Streams one document privately to the owning tenant.
   *
   * @remarks Compliance evidence never uses public capability URLs; bytes
   * pass through the API after authorization.
   */
  @Get(':documentId/content')
  @Scopes('tenant')
  @RequiresPermission('view:settings')
  async downloadDocument(
    @Param('documentId') documentId: string,
    @Req() request: Request & { auth?: AuthContext },
    @Res() response: Response,
  ): Promise<void> {
    this.requireTenant(request.auth);
    const auth = request.auth;

    const document = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as typeof this.prisma.db;
        return await tx.tenantComplianceDocument.findFirst({
          where: { id: documentId, tenantId: auth.tenantId, deletedAt: null, status: 'active' },
        });
      },
    );
    if (!document) throw new NotFoundException('Document not found');

    const stream = await this.storage.openReadStream(document.objectKey);
    response.setHeader('content-type', document.contentType);
    response.setHeader(
      'content-disposition',
      `attachment; filename="${encodeURIComponent(document.fileName)}"`,
    );
    response.setHeader('cache-control', 'private, no-store');
    stream.pipe(response);
  }
}
