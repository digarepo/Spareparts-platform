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
import { RequiresPermission } from '../../auth/decorators/requires-permission.decorator';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import { CurrentRequest } from '../../http/decorators/tenant-context.decorator';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { TenantStaffService } from './tenant-staff.service';

function requireAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth) {
    throw new ForbiddenException('A verified authentication context is required');
  }
  return request.auth;
}

/**
 * Tenant staff governance endpoints.
 *
 * @remarks
 * Staff management executes inside exactly one tenant boundary. Tenant
 * callers are permission-gated in tenant scope; the platform scope is
 * admitted on the invite route exclusively for the provisioning-time owner
 * bootstrap, which the service gates on the platform `act:tenants`
 * permission instead.
 */
@Controller('tenant/staff')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard)
export class TenantStaffController {
  constructor(private readonly service: TenantStaffService) {}

  @Get()
  @Scopes('tenant')
  @RequiresPermission('view:staff')
  async listStaff(
    @Query() query: Record<string, unknown>,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.listStaff(query, requireAuth(request));
  }

  @Get(':staffId')
  @Scopes('tenant')
  @RequiresPermission('view:staff')
  async getStaffDetail(
    @Param('staffId') staffId: string,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.getStaffDetail(staffId, requireAuth(request));
  }

  @Post()
  @Scopes('tenant', 'platform')
  async inviteStaff(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.inviteStaff(body, requireAuth(request), context);
  }

  @Post(':staffId/roles/assign')
  @Scopes('tenant')
  @RequiresPermission('act:staff')
  async assignRole(
    @Param('staffId') staffId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.assignRole(staffId, body, requireAuth(request), context);
  }

  @Post(':staffId/roles/revoke')
  @Scopes('tenant')
  @RequiresPermission('act:staff')
  async revokeRole(
    @Param('staffId') staffId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.revokeRole(staffId, body, requireAuth(request), context);
  }

  @Post(':staffId/disable')
  @Scopes('tenant')
  @RequiresPermission('act:staff')
  async disableStaff(
    @Param('staffId') staffId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.disableStaff(staffId, body, requireAuth(request), context);
  }

  @Post(':staffId/reactivate')
  @Scopes('tenant')
  @RequiresPermission('act:staff')
  async reactivateStaff(
    @Param('staffId') staffId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.reactivateStaff(staffId, body, requireAuth(request), context);
  }
}
