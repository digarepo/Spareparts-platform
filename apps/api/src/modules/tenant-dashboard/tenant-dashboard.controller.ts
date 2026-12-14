import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';

import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import { ActiveTenantGuard } from '../../auth/guards/active-tenant.guard';
import { RequiresPermission } from '../../auth/decorators/requires-permission.decorator';
import type { AuthContext } from '../../prisma/auth-context.extension';

import { TenantDashboardService } from './tenant-dashboard.service';

function requireAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth) {
    throw new Error('Authentication context is required');
  }
  return request.auth;
}

/**
 * Tenant dashboard aggregation endpoint.
 *
 * @remarks Read-only; every figure is computed inside the caller's tenant
 * boundary and gated on the tenant-scoped view:dashboard permission.
 */
@Controller('tenant/dashboard')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard, ActiveTenantGuard)
export class TenantDashboardController {
  constructor(private readonly service: TenantDashboardService) {}

  @Get()
  @Scopes('tenant')
  @RequiresPermission('view:dashboard')
  async getDashboard(@Req() request: Request & { auth?: AuthContext }) {
    return await this.service.getDashboard(requireAuth(request));
  }

  /**
   * Returns bounded daily operational trend series for the caller's tenant.
   *
   * @param query - Raw query-string input carrying the bounded window.
   * @param request - HTTP request carrying the verified tenant context.
   * @returns Contract-validated trend series with explicit zero days.
   */
  @Get('trends')
  @Scopes('tenant')
  @RequiresPermission('view:dashboard')
  async getTrends(@Query() query: unknown, @Req() request: Request & { auth?: AuthContext }) {
    return await this.service.getTrends(query, requireAuth(request));
  }
}
