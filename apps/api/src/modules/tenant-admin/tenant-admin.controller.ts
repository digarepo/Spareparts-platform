import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { RequestContext } from '@spareparts/contracts';

import { Scopes } from '../../auth/decorators/scopes.decorator';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { CurrentRequest } from '../../http/decorators/tenant-context.decorator';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { createMediaStorage } from '../tenant-catalog/media/media-storage';
import { TenantAdminService } from './tenant-admin.service';

/** Platform-governed tenant administration endpoints. */
@Controller('admin/tenants')
@UseGuards(AuthGuard, ScopesGuard)
export class TenantAdminController {
  /**
   * Creates the tenant-administration controller.
   *
   * @param service - Read-only tenant directory application service.
   */
  constructor(private readonly service: TenantAdminService) {}

  /**
   * Lists tenants with bounded platform-safe filters and pagination.
   *
   * @param query - Raw HTTP query-string parameters.
   * @returns A contract-validated tenant-list response.
   */
  @Get()
  @Scopes('platform')
  async listTenants(@Query() query: Record<string, unknown>) {
    return await this.service.listTenants(query);
  }

  /**
   * Returns privacy-safe aggregate tenant lifecycle and creation metrics.
   *
   * @param request - HTTP request carrying the verified platform context.
   * @returns Aggregate counts only; no tenant identifiers or rows.
   */
  @Get('metrics')
  @Scopes('platform')
  async getTenantMetrics(@Req() request: Request & { auth?: AuthContext }) {
    return await this.service.getTenantMetrics(requirePlatformAuth(request));
  }

  /**
   * Returns one redacted tenant detail envelope with aggregate-only operational counts.
   *
   * @param tenantId - Tenant identifier path parameter.
   * @returns A contract-validated tenant detail response.
   */
  @Get(':tenantId')
  @Scopes('platform')
  async getTenantDetail(@Param('tenantId') tenantId: string) {
    return await this.service.getTenantDetail(tenantId);
  }

  /**
   * Applies one bounded platform governance/compliance flag transition.
   *
   * @param tenantId - Tenant identifier path parameter.
   * @param body - Raw JSON mutation body.
   * @param request - HTTP request carrying the verified auth context.
   * @param context - Request trust-boundary context carrying the correlation ID.
   * @returns Active tenant flags plus a durable audit reference.
   */
  @Post(':tenantId/flags')
  @Scopes('platform')
  async updateTenantGovernanceFlag(
    @Param('tenantId') tenantId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.updateTenantGovernanceFlag(
      tenantId,
      body,
      requirePlatformAuth(request),
      context,
    );
  }

  /**
   * Applies a platform-governed lifecycle transition to one tenant.
   *
   * @param tenantId - Tenant identifier path parameter.
   * @param body - Raw JSON mutation body.
   * @param request - HTTP request carrying the verified auth context.
   * @param context - Request trust-boundary context carrying the correlation ID.
   * @returns The updated tenant plus a durable audit reference.
   */
  /**
   * Lists compliance document metadata for platform licensing review.
   *
   * @param tenantId - Tenant identifier path parameter.
   * @param request - Express request carrying the verified auth context.
   * @returns Document metadata rows, newest first. Never object keys.
   */
  @Get(':tenantId/documents')
  @Scopes('platform')
  async listTenantDocuments(
    @Param('tenantId') tenantId: string,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    if (!request.auth) {
      throw new ForbiddenException('A verified authentication context is required');
    }
    return await this.service.listTenantComplianceDocuments(tenantId, request.auth.accountId);
  }

  /**
   * Streams one compliance document inline for platform review.
   *
   * @remarks Inline disposition so reviewers view evidence in the browser;
   * bytes are private, never cached, and never use public capability URLs.
   */
  @Get(':tenantId/documents/:documentId/content')
  @Scopes('platform')
  async streamTenantDocument(
    @Param('tenantId') tenantId: string,
    @Param('documentId') documentId: string,
    @Req() request: Request & { auth?: AuthContext },
    @Res() response: Response,
  ): Promise<void> {
    if (!request.auth) {
      throw new ForbiddenException('A verified authentication context is required');
    }
    const document = await this.service.getTenantComplianceDocumentForReview(
      tenantId,
      documentId,
      request.auth.accountId,
    );
    if (!document) throw new NotFoundException('Document not found');

    const storage = createMediaStorage();
    const stream = await storage.openReadStream(document.objectKey);
    response.setHeader('content-type', document.contentType);
    response.setHeader('content-disposition', 'inline');
    response.setHeader('cache-control', 'private, no-store');
    response.setHeader('x-content-type-options', 'nosniff');
    stream.pipe(response);
  }

  /**
   * Applies one platform licensing-verification decision for a tenant.
   *
   * @param tenantId - Tenant identifier path parameter.
   * @param body - Raw JSON mutation body.
   * @param request - Express request carrying the verified auth context.
   * @param context - Request trust-boundary context.
   * @returns The new verification state and durable audit reference.
   */
  @Post(':tenantId/verification')
  @Scopes('platform')
  async updateTenantVerification(
    @Param('tenantId') tenantId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    if (!request.auth) {
      throw new ForbiddenException('A verified authentication context is required');
    }
    return await this.service.updateTenantVerification(tenantId, body, request.auth, context);
  }

  @Post(':tenantId/status')
  @Scopes('platform')
  async updateTenantStatus(
    @Param('tenantId') tenantId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.updateTenantStatus(
      tenantId,
      body,
      requirePlatformAuth(request),
      context,
    );
  }
}

function requirePlatformAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth || request.auth.scope !== 'platform') {
    throw new ForbiddenException('Platform tenant governance context is unavailable');
  }
  return request.auth;
}
