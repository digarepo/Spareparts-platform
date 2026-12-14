import {
  Body,
  Controller,
  Delete,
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
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { CurrentRequest } from '../../http/decorators/tenant-context.decorator';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { AuditAdminService } from './audit-admin.service';

@Controller('admin/audit')
@UseGuards(AuthGuard, ScopesGuard)
export class AuditAdminController {
  constructor(private readonly service: AuditAdminService) {}

  @Get('events')
  @Scopes('platform')
  async events(@Query() query: unknown, @Req() request: Request & { auth?: AuthContext }) {
    return await this.service.listEvents(query, requirePlatformAuth(request));
  }

  @Get('actions')
  @Scopes('platform')
  async actions(@Req() request: Request & { auth?: AuthContext }) {
    return await this.service.listActions(requirePlatformAuth(request));
  }

  @Get('views')
  @Scopes('platform')
  async views(@Req() request: Request & { auth?: AuthContext }) {
    return await this.service.listViews(requirePlatformAuth(request));
  }

  @Post('views')
  @Scopes('platform')
  async createView(@Body() body: unknown, @Req() request: Request & { auth?: AuthContext }) {
    return await this.service.createView(body, requirePlatformAuth(request));
  }

  @Delete('views/:viewId')
  @Scopes('platform')
  async deleteView(
    @Param('viewId') viewId: string,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.deleteView(viewId, requirePlatformAuth(request));
  }

  @Post('export')
  @Scopes('platform')
  async exportEvents(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.exportEvents(body, requirePlatformAuth(request), context);
  }

  @Get('events/:eventRef')
  @Scopes('platform')
  async event(
    @Param('eventRef') eventRef: string,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.getEvent(eventRef, requirePlatformAuth(request));
  }
}

function requirePlatformAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth || request.auth.scope !== 'platform') {
    throw new ForbiddenException('Platform audit context is unavailable');
  }
  return request.auth;
}
