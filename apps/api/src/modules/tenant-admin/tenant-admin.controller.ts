import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { RequestContext } from '@spareparts/contracts';

import { Scopes } from '../../auth/decorators/scopes.decorator';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { CurrentRequest } from '../../http/decorators/tenant-context.decorator';
import type { AuthContext } from '../../prisma/auth-context.extension';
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
