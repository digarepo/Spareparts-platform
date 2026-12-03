import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import {
  generateULID,
  type RequestContext,
  TenantSettingsMutationResponseSchema,
  TenantSettingsSchema,
  UpdateTenantSettingsRequestSchema,
  type TenantSettings,
  type TenantSettingsMutationResponse,
} from '@spareparts/contracts';

import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Tenant-owned store profile settings service.
 *
 * @remarks
 * - **Scope:** exactly one tenant boundary, forced from the verified auth
 *   context. The `Tenant` table carries no row-level security, so every
 *   query scopes explicitly by the caller's tenant id.
 * - **Ownership:** only tenant-owned profile fields (name, description)
 *   are mutable here. Platform-governed lifecycle status is never writable
 *   through this surface.
 * - **Auditability:** every successful mutation writes its audit row in the
 *   same transaction; no-op submissions are rejected as conflicts before
 *   any write so audit rows always represent real change.
 */
@Injectable()
export class TenantSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Resolves the tenant boundary strictly from the verified auth context. */
  private requireTenantId(auth: AuthContext): string {
    if (!auth.tenantId) {
      throw new ForbiddenException('A tenant scope is required for tenant settings');
    }
    return auth.tenantId;
  }

  /** Reads the tenant-owned settings state for the caller's tenant. */
  async getSettings(auth: AuthContext): Promise<TenantSettings> {
    const tenantId = this.requireTenantId(auth);
    const tenant = await this.prisma.db.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true, description: true, updatedAt: true },
    });
    if (!tenant) {
      throw new NotFoundException('Tenant not found');
    }
    return TenantSettingsSchema.parse({
      name: tenant.name,
      description: tenant.description ?? null,
      updatedAt: tenant.updatedAt.toISOString(),
    });
  }

  /**
   * Applies a tenant-owned settings mutation with transactional audit evidence.
   */
  async updateSettings(
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<TenantSettingsMutationResponse> {
    const request = UpdateTenantSettingsRequestSchema.parse(input);
    const tenantId = this.requireTenantId(auth);
    const correlationId = requestContext.correlationId;

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;

      const current = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { name: true, description: true },
      });
      if (!current) {
        throw new NotFoundException('Tenant not found');
      }

      const changedKeys: string[] = [];
      const beforeValues: Record<string, string | null> = {};
      const afterValues: Record<string, string | null> = {};

      if (request.name !== undefined && request.name !== current.name) {
        changedKeys.push('name');
        beforeValues.name = current.name;
        afterValues.name = request.name;
      }
      const nextDescription =
        request.description === undefined ? undefined : request.description ?? null;
      if (nextDescription !== undefined && nextDescription !== (current.description ?? null)) {
        changedKeys.push('description');
        beforeValues.description = current.description ?? null;
        afterValues.description = nextDescription;
      }

      if (changedKeys.length === 0) {
        throw new ConflictException('The submitted settings match the current values');
      }

      const data: { name?: string; description?: string | null } = {};
      if (changedKeys.includes('name')) data.name = afterValues.name as string;
      if (changedKeys.includes('description')) data.description = afterValues.description ?? null;

      const updated = await tx.tenant.update({
        where: { id: tenantId },
        data,
        select: { name: true, description: true, updatedAt: true },
      });

      const auditId = generateULID();
      await tx.tenantSettingsAudit.create({
        data: {
          id: auditId,
          tenantId,
          changedKeys,
          beforeValues,
          afterValues,
          outcome: 'success',
          actorAccountId: auth.accountId,
          actorType: 'tenant',
          reason: request.reason,
          correlationId,
        },
      });

      return TenantSettingsMutationResponseSchema.parse({
        settings: {
          name: updated.name,
          description: updated.description ?? null,
          updatedAt: updated.updatedAt.toISOString(),
        },
        auditReference: auditId,
        correlationId,
      });
    });
  }
}
