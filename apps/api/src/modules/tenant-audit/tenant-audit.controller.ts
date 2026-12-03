import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

import { Scopes } from '../../auth/decorators/scopes.decorator';
import { RequiresPermission } from '../../auth/decorators/requires-permission.decorator';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { TenantAuditService } from './tenant-audit.service';

function requireAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth) {
    throw new ForbiddenException('A verified authentication context is required');
  }
  return request.auth;
}

/**
 * Read-only tenant audit visibility endpoints.
 *
 * @remarks Tenant callers see only their own tenant's audit evidence. No
 * mutation, export, or cross-tenant access exists on this surface.
 */
@Controller('tenant/audit')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard)
export class TenantAuditController {
  constructor(private readonly service: TenantAuditService) {}

  @Get()
  @Scopes('tenant')
  @RequiresPermission('view:audit')
  async listEvents(
    @Query() query: Record<string, unknown>,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.listEvents(query, requireAuth(request));
  }

  @Get(':eventRef')
  @Scopes('tenant')
  @RequiresPermission('view:audit')
  async getEvent(
    @Param('eventRef') eventRef: string,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.getEvent(eventRef, requireAuth(request));
  }
}
