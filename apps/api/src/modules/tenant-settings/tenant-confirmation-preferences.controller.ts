import { Body, Controller, ForbiddenException, Get, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { ulid } from 'ulid';
import {
  TenantConfirmationPreferencesResponseSchema,
  UpdateTenantConfirmationPreferencesRequestSchema,
  type TenantConfirmationPreferencesResponse,
} from '@spareparts/contracts/tenant';

import { Scopes } from '../../auth/decorators/scopes.decorator';
import { RequiresPermission } from '../../auth/decorators/requires-permission.decorator';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import type { Prisma } from '@prisma/client';

import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';
import { PrismaService } from '../../prisma/prisma.service';

function requireAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth) {
    throw new ForbiddenException('A verified authentication context is required');
  }
  return request.auth;
}

function requireTenantId(auth: AuthContext): string {
  if (!auth.tenantId) {
    throw new ForbiddenException('A tenant scope is required for confirmation preferences');
  }
  return auth.tenantId;
}

/**
 * Tenant automatic-confirmation opt-in.
 *
 * @remarks The opt-in is real configuration evaluated by the shadow policy,
 * but enforcement does not exist in this release: the response contract
 * carries `enforcementActive: false` so no client can imply orders are ever
 * confirmed automatically. Mutations are audited through tenant settings
 * audit exactly like other governed settings.
 */
@Controller('tenant/settings/confirmation-preferences')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard)
export class TenantConfirmationPreferencesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Scopes('tenant')
  @RequiresPermission('view:settings')
  async getPreferences(
    @Req() request: Request & { auth?: AuthContext },
  ): Promise<TenantConfirmationPreferencesResponse> {
    const auth = requireAuth(request);
    const tenantId = requireTenantId(auth);
    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const row = await tx.tenantConfirmationPreferences.findUnique({ where: { tenantId } });
      return TenantConfirmationPreferencesResponseSchema.parse({
        automaticConfirmationOptIn: row?.automaticConfirmationOptIn === true,
        enforcementActive: false,
      });
    });
  }

  @Put()
  @Scopes('tenant')
  @RequiresPermission('act:settings')
  async updatePreferences(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
  ): Promise<TenantConfirmationPreferencesResponse> {
    const auth = requireAuth(request);
    const tenantId = requireTenantId(auth);
    const parsed = UpdateTenantConfirmationPreferencesRequestSchema.parse(body);
    const correlationId = ulid();

    return AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const before = await tx.tenantConfirmationPreferences.findUnique({
        where: { tenantId },
      });
      await tx.tenantConfirmationPreferences.upsert({
        where: { tenantId },
        create: {
          id: ulid(),
          tenantId,
          automaticConfirmationOptIn: parsed.automaticConfirmationOptIn,
        },
        update: { automaticConfirmationOptIn: parsed.automaticConfirmationOptIn },
      });
      // Governed settings audit, consistent with tenant settings audit shape.
      await tx.tenantSettingsAudit.create({
        data: {
          id: ulid(),
          tenantId,
          changedKeys: ['automaticConfirmationOptIn'],
          beforeValues: {
            automaticConfirmationOptIn: before?.automaticConfirmationOptIn ?? false,
          },
          afterValues: { automaticConfirmationOptIn: parsed.automaticConfirmationOptIn },
          outcome: 'success',
          actorAccountId: auth.accountId,
          actorType: 'tenant',
          reason: 'Merchant updated automatic confirmation opt-in',
          correlationId,
        },
      });
      return TenantConfirmationPreferencesResponseSchema.parse({
        automaticConfirmationOptIn: parsed.automaticConfirmationOptIn,
        enforcementActive: false,
      });
    });
  }
}
