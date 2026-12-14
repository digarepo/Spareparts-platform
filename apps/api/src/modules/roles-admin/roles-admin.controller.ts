import { Controller, ForbiddenException, Get, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';

import { Scopes } from '../../auth/decorators/scopes.decorator';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { RolesAdminService } from './roles-admin.service';

/** Platform-governed roles and permissions endpoints. */
@Controller('admin/roles')
@UseGuards(AuthGuard, ScopesGuard)
export class RolesAdminController {
  /**
   * Creates the roles-administration controller.
   *
   * @param service - Read-only roles and permissions application service.
   */
  constructor(private readonly service: RolesAdminService) {}

  /**
   * Lists platform roles with their permission grants and assignment counts.
   *
   * @param request - HTTP request carrying the verified auth context.
   * @returns A contract-validated roles and permissions matrix response.
   */
  @Get()
  @Scopes('platform')
  async listRoles(@Req() request: Request & { auth?: AuthContext }) {
    return await this.service.listRoles(requirePlatformAuth(request));
  }
}

function requirePlatformAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth || request.auth.scope !== 'platform') {
    throw new ForbiddenException('Platform roles administration context is unavailable');
  }
  return request.auth;
}
