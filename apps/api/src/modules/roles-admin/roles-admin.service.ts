import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  AdminRolesListResponseSchema,
  type AdminRolesListResponse,
} from '@spareparts/contracts/admin';

import { AuthService } from '../../auth/auth.service';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { PrismaService } from '../../prisma/prisma.service';

/** Platform roles-and-permissions application service. */
@Injectable()
export class RolesAdminService {
  /**
   * Creates the roles-administration service.
   *
   * @param prisma - Nest-managed Prisma client boundary.
   * @param authService - Durable IAM authorization-context reader.
   */
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
  ) {}

  /**
   * Lists platform roles with their permission grants and assignment counts.
   *
   * @param auth - Verified platform authentication context.
   * @returns A contract-validated roles and permissions matrix response.
   */
  async listRoles(auth: AuthContext): Promise<AdminRolesListResponse> {
    await this.requireRolesViewPermission(auth.accountId);

    const roles = await this.prisma.db.role.findMany({
      where: { scopeCode: 'platform' },
      orderBy: [{ name: 'asc' }, { code: 'asc' }],
      select: {
        code: true,
        name: true,
        description: true,
        rolePermissions: {
          orderBy: { grantedAt: 'asc' },
          select: {
            permission: { select: { code: true, action: true, description: true } },
          },
        },
        _count: { select: { accountRoles: true } },
      },
    });

    return AdminRolesListResponseSchema.parse({
      roles: roles.map((role) => ({
        code: role.code,
        name: role.name,
        description: role.description,
        permissions: role.rolePermissions.map((grant) => ({
          code: grant.permission.code,
          action: grant.permission.action,
          description: grant.permission.description,
        })),
        memberCount: role._count.accountRoles,
      })),
    });
  }

  /**
   * Enforces the durable platform permission required to view the roles matrix.
   *
   * @param accountId - Verified platform account identifier from the JWT auth context.
   */
  private async requireRolesViewPermission(accountId: string): Promise<void> {
    const authorization = await this.authService.getAuthorizationContext(accountId);
    if (!authorization.permissions.includes('view:roles')) {
      throw new ForbiddenException('The view:roles permission is required');
    }
  }
}
