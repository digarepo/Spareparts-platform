import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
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

  @Get('audit/:eventId')
  @Scopes('platform')
  audit(@Req() request: Request & { auth?: AuthContext }, @Param('eventId') eventId: string) {
    if (!z.string().ulid().safeParse(eventId).success)
      throw new BadRequestException('Invalid audit identifier');
    return this.service.getAuditEvent(requirePlatformAuth(request), eventId);
  }

  @Get(':policyId/diff')
  @Scopes('platform')
  diff(
    @Req() request: Request & { auth?: AuthContext },
    @Param('policyId') id: string,
    @Query() input: unknown,
  ) {
    return this.service.getDiff(requirePlatformAuth(request), id, input);
  }

  @Get(':policyId/history')
  @Scopes('platform')
  history(
    @Req() request: Request & { auth?: AuthContext },
    @Param('policyId') id: string,
    @Query('cursor') cursor?: string,
  ) {
    const parsed = z.string().ulid().optional().safeParse(cursor);
    if (!parsed.success) throw new BadRequestException('Invalid history cursor');
    return this.service.getHistory(requirePlatformAuth(request), id, parsed.data);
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
