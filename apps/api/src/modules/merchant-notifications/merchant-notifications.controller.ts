import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

import { Scopes } from '../../auth/decorators/scopes.decorator';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { ActiveTenantGuard } from '../../auth/guards/active-tenant.guard';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { MerchantNotificationsService } from './merchant-notifications.service';

function requireAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth) {
    throw new ForbiddenException('A verified authentication context is required');
  }
  return request.auth;
}

/**
 * Recipient-scoped merchant notification endpoints.
 *
 * @remarks These surfaces expose only the authenticated recipient's own
 * personal rows; they require an active tenant session and deliberately no
 * order permission, because notification access is inherent to the staff
 * member's own operational data. Acting on orders is never possible here:
 * order mutations live exclusively on the permission-gated order endpoints.
 */
@Controller('tenant')
@UseGuards(AuthGuard, ScopesGuard, ActiveTenantGuard)
export class MerchantNotificationsController {
  constructor(private readonly service: MerchantNotificationsService) {}

  @Get('notifications')
  @Scopes('tenant')
  async listNotifications(
    @Query() query: Record<string, unknown>,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.listNotifications(requireAuth(request), query);
  }

  @Get('notifications/unread-count')
  @Scopes('tenant')
  async unreadCount(@Req() request: Request & { auth?: AuthContext }) {
    return await this.service.unreadCount(requireAuth(request));
  }

  @Post('notifications/read-all')
  @Scopes('tenant')
  async markAllRead(@Req() request: Request & { auth?: AuthContext }) {
    return await this.service.markAllRead(requireAuth(request));
  }

  @Post('notifications/:entryId/read')
  @Scopes('tenant')
  async markRead(
    @Param('entryId') entryId: string,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.markRead(requireAuth(request), entryId);
  }

  @Get('notification-preferences')
  @Scopes('tenant')
  async getPreferences(@Req() request: Request & { auth?: AuthContext }) {
    return await this.service.getPreferences(requireAuth(request));
  }

  @Patch('notification-preferences')
  @Scopes('tenant')
  async updatePreferences(@Body() body: unknown, @Req() request: Request & { auth?: AuthContext }) {
    return await this.service.updatePreferences(requireAuth(request), body);
  }

  @Get('push-subscriptions/vapid-key')
  @Scopes('tenant')
  async vapidKey() {
    return await this.service.getVapidPublicKey();
  }

  @Get('push-subscriptions')
  @Scopes('tenant')
  async listPushSubscriptions(@Req() request: Request & { auth?: AuthContext }) {
    return await this.service.listPushSubscriptions(requireAuth(request));
  }

  @Post('push-subscriptions/unsubscribe')
  @Scopes('tenant')
  async unsubscribePushEndpoint(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.unsubscribePushEndpoint(requireAuth(request), body);
  }

  @Post('push-subscriptions')
  @Scopes('tenant')
  async enrollPushSubscription(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.enrollPushSubscription(
      requireAuth(request),
      body,
      request.headers['user-agent'],
    );
  }

  @Delete('push-subscriptions/:subscriptionId')
  @Scopes('tenant')
  async deletePushSubscription(
    @Param('subscriptionId') subscriptionId: string,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.deletePushSubscription(requireAuth(request), subscriptionId);
  }
}
