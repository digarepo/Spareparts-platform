import { Controller, ForbiddenException, Get, Param, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { PoliciesAdminService } from './policies-admin.service';

@Controller('admin/policies')
@UseGuards(AuthGuard, ScopesGuard)
export class PoliciesAdminController {
  constructor(private readonly service: PoliciesAdminService) {}

  @Get()
  @Scopes('platform')
  list(@Req() request: Request & { auth?: AuthContext }) {
    return this.service.listPolicies(requirePlatformAuth(request));
  }

  @Get(':policyId')
  @Scopes('platform')
  detail(@Req() request: Request & { auth?: AuthContext }, @Param('policyId') id: string) {
    return this.service.getPolicy(requirePlatformAuth(request), id);
  }
}

function requirePlatformAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth || request.auth.scope !== 'platform')
    throw new ForbiddenException('Platform policy context is unavailable');
  return request.auth;
}
