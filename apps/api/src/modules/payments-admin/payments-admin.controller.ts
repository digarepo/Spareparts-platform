import { Controller, ForbiddenException, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { PaymentsAdminService } from './payments-admin.service';

@Controller('admin/payments')
@UseGuards(AuthGuard, ScopesGuard)
export class PaymentsAdminController {
  constructor(private readonly service: PaymentsAdminService) {}

  @Get('metrics')
  @Scopes('platform')
  async metrics(@Query() query: unknown, @Req() request: Request & { auth?: AuthContext }) {
    return await this.service.metrics(query, requirePlatformAuth(request));
  }

  @Get('collections')
  @Scopes('platform')
  async collections(@Query() query: unknown, @Req() request: Request & { auth?: AuthContext }) {
    return await this.service.listCollections(query, requirePlatformAuth(request));
  }

  @Get('events')
  @Scopes('platform')
  async events(@Query() query: unknown, @Req() request: Request & { auth?: AuthContext }) {
    return await this.service.listEvents(query, requirePlatformAuth(request));
  }

  @Get('events/:eventId')
  @Scopes('platform')
  async event(@Param('eventId') eventId: string, @Req() request: Request & { auth?: AuthContext }) {
    return await this.service.getEvent(eventId, requirePlatformAuth(request));
  }
}

function requirePlatformAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth || request.auth.scope !== 'platform') {
    throw new ForbiddenException('Platform payments observability context is unavailable');
  }
  return request.auth;
}
