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

import { AuthGuard } from '../../../auth/guards/auth.guard';
import { ScopesGuard } from '../../../auth/guards/scopes.guard';
import { PermissionsGuard } from '../../../auth/guards/permissions.guard';
import { Scopes } from '../../../auth/decorators/scopes.decorator';
import { RequiresPermission } from '../../../auth/decorators/requires-permission.decorator';
import { getRequestContext } from '../../../infrastructure/request-context';
import type { AuthContext } from '../../../prisma/auth-context.extension';
import { OrderEventOperationsService } from './order-event-operations.service';

@Controller('admin/order-event-deliveries')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard)
export class OrderEventOperationsController {
  constructor(private readonly service: OrderEventOperationsService) {}

  @Get('metrics')
  @Scopes('platform')
  @RequiresPermission('view:order-event-operations')
  async metrics(@Req() request: Request & { auth?: AuthContext }) {
    return this.service.metrics(requirePlatformAuth(request));
  }

  @Get('dead-letters')
  @Scopes('platform')
  @RequiresPermission('view:order-event-operations')
  async deadLetters(@Query() query: unknown, @Req() request: Request & { auth?: AuthContext }) {
    return this.service.listDeadLetters(query, requirePlatformAuth(request));
  }

  @Post(':deliveryId/replay')
  @Scopes('platform')
  @RequiresPermission('act:order-event-replay')
  async replay(
    @Param('deliveryId') deliveryId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return this.service.replay(deliveryId, body, requirePlatformAuth(request), getRequestContext());
  }
}

function requirePlatformAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth || request.auth.scope !== 'platform') {
    throw new ForbiddenException('Platform order-event operations context is unavailable');
  }
  return request.auth;
}
