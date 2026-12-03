import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Patch,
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
import { TenantSettingsService } from './tenant-settings.service';

function requireAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth) {
    throw new ForbiddenException('A verified authentication context is required');
  }
  return request.auth;
}

/**
 * Tenant-owned settings endpoints.
 *
 * @remarks Only tenant-owned store profile fields are exposed here.
 * Platform-governed tenant lifecycle and provisioning data never appear on
 * this surface.
 */
@Controller('tenant/settings')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard)
export class TenantSettingsController {
  constructor(private readonly service: TenantSettingsService) {}

  @Get()
  @Scopes('tenant')
  @RequiresPermission('view:settings')
  async getSettings(@Req() request: Request & { auth?: AuthContext }) {
    return await this.service.getSettings(requireAuth(request));
  }

  @Patch()
  @Scopes('tenant')
  @RequiresPermission('act:settings')
  async updateSettings(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.updateSettings(body, requireAuth(request), context);
  }
}
