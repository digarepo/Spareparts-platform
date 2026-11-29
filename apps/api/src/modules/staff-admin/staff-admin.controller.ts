import { Controller, ForbiddenException, Get, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';

import { Scopes } from '../../auth/decorators/scopes.decorator';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { StaffAdminService } from './staff-admin.service';

/** Platform-governed staff administration endpoints. */
@Controller('admin/staff')
@UseGuards(AuthGuard, ScopesGuard)
export class StaffAdminController {
  /**
   * Creates the staff-administration controller.
   *
   * @param service - Read-only staff-directory application service.
   */
  constructor(private readonly service: StaffAdminService) {}

  /**
   * Lists platform staff accounts with bounded filters and pagination.
   *
   * @param query - Raw HTTP query-string parameters.
   * @param request - HTTP request carrying the verified auth context.
   * @returns A contract-validated staff-directory response.
   */
  @Get()
  @Scopes('platform')
  async listStaff(
    @Query() query: Record<string, unknown>,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.listStaff(query, requirePlatformAuth(request));
  }
}

function requirePlatformAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth || request.auth.scope !== 'platform') {
    throw new ForbiddenException('Platform staff administration context is unavailable');
  }
  return request.auth;
}
