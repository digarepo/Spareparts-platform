import { Controller, Get, Request, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedRequest } from '../../types/request.types';

/** Customer-owned outbound notification delivery history. */
@ApiTags('notifications')
@Controller('notifications')
@UseGuards(AuthGuard, ScopesGuard)
export class NotificationsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Scopes('customer')
  async list(@Request() request: AuthenticatedRequest) {
    const identityId = request.user.identityId as string;
    const identity = await this.prisma.db.identity.findUnique({
      where: { id: identityId },
      select: { email: true },
    });
    if (!identity) return { notifications: [] };

    const notifications = await this.prisma.db.notificationEvent.findMany({
      where: { recipient: { equals: identity.email, mode: 'insensitive' } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        channel: true,
        template: true,
        status: true,
        correlationId: true,
        createdAt: true,
      },
    });

    return {
      notifications: notifications.map((notification) => ({
        ...notification,
        createdAt: notification.createdAt.toISOString(),
      })),
    };
  }
}
