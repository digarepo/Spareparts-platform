import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  ReplaceTenantOperatingHoursRequestSchema,
  TenantOperatingHoursResponseSchema,
  type TenantOperatingHoursResponse,
} from '@spareparts/contracts';

import { Scopes } from '../../auth/decorators/scopes.decorator';
import { RequiresPermission } from '../../auth/decorators/requires-permission.decorator';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { PrismaService } from '../../prisma/prisma.service';

function requireAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth) {
    throw new ForbiddenException('A verified authentication context is required');
  }
  return request.auth;
}

function requireTenantId(auth: AuthContext): string {
  if (!auth.tenantId) {
    throw new ForbiddenException('A tenant scope is required for operating hours');
  }
  return auth.tenantId;
}

/**
 * Tenant operating hours in Africa/Addis_Ababa.
 *
 * @remarks Hours gate interruption channels only (web push, SMS); the silent
 * durable inbox history is never delayed. A tenant with no rows is treated
 * as always open. The week is replaced atomically: exactly seven rows, one
 * per ISO weekday, inside a single transaction.
 */
@Controller('tenant/settings/operating-hours')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard)
export class TenantOperatingHoursController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Scopes('tenant')
  @RequiresPermission('view:settings')
  async getOperatingHours(
    @Req() request: Request & { auth?: AuthContext },
  ): Promise<TenantOperatingHoursResponse> {
    const tenantId = requireTenantId(requireAuth(request));
    const rows = await this.prisma.db.tenantOperatingHours.findMany({
      where: { tenantId },
      orderBy: { weekday: 'asc' },
    });
    return TenantOperatingHoursResponseSchema.parse({
      timezone: 'Africa/Addis_Ababa',
      days: rows.map((row) => ({
        weekday: row.weekday,
        closed: row.closed,
        openMinute: row.openMinute,
        closeMinute: row.closeMinute,
      })),
    });
  }

  @Put()
  @Scopes('tenant')
  @RequiresPermission('act:settings')
  async replaceOperatingHours(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
  ): Promise<TenantOperatingHoursResponse> {
    const tenantId = requireTenantId(requireAuth(request));
    const parsed = ReplaceTenantOperatingHoursRequestSchema.parse(body ?? {});

    await this.prisma.db.$transaction(async (tx) => {
      await tx.tenantOperatingHours.deleteMany({ where: { tenantId } });
      for (const day of parsed.days) {
        await tx.tenantOperatingHours.create({
          data: {
            tenantId,
            weekday: day.weekday,
            closed: day.closed,
            openMinute: day.closed ? null : day.openMinute,
            closeMinute: day.closed ? null : day.closeMinute,
          },
        });
      }
    });

    const rows = await this.prisma.db.tenantOperatingHours.findMany({
      where: { tenantId },
      orderBy: { weekday: 'asc' },
    });
    return TenantOperatingHoursResponseSchema.parse({
      timezone: 'Africa/Addis_Ababa',
      days: rows.map((row) => ({
        weekday: row.weekday,
        closed: row.closed,
        openMinute: row.openMinute,
        closeMinute: row.closeMinute,
      })),
    });
  }
}
