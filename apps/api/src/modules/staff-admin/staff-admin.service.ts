import { ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AdminStaffAccountStatusSchema,
  AdminStaffListQuerySchema,
  AdminStaffListResponseSchema,
  type AdminStaffListResponse,
} from '@spareparts/contracts/admin';

import { AuthService } from '../../auth/auth.service';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { PrismaService } from '../../prisma/prisma.service';

function firstQueryValue(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

function normalizeQueryInput(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(
    Object.entries(input as Record<string, unknown>).map(([key, value]) => [
      key,
      firstQueryValue(value),
    ]),
  );
}

/** Platform staff-directory application service. */
@Injectable()
export class StaffAdminService {
  /**
   * Creates the staff-administration service.
   *
   * @param prisma - Nest-managed Prisma client boundary.
   * @param authService - Durable IAM authorization-context reader.
   */
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
  ) {}

  /**
   * Lists platform staff accounts with bounded filters and stable pagination.
   *
   * @param input - Raw HTTP query-string input.
   * @param auth - Verified platform authentication context.
   * @returns A contract-validated staff-directory response.
   */
  async listStaff(input: unknown, auth: AuthContext): Promise<AdminStaffListResponse> {
    const query = AdminStaffListQuerySchema.parse(normalizeQueryInput(input));
    await this.requireStaffViewPermission(auth.accountId);

    const where: Prisma.AccountWhereInput = {
      scopeCode: 'platform',
      tenantId: null,
    };
    if (query.q) {
      where.OR = [
        { id: { contains: query.q, mode: 'insensitive' } },
        { identity: { email: { contains: query.q, mode: 'insensitive' } } },
      ];
    }
    if (query.status) where.accountStatusCode = query.status;
    if (query.role) {
      where.accountRoles = {
        some: {
          roleCode: query.role,
          role: { scopeCode: 'platform' },
        },
      };
    }

    const [rows, total, roleOptions] = await Promise.all([
      this.prisma.db.account.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.page_size,
        take: query.page_size,
        select: {
          id: true,
          accountStatusCode: true,
          createdAt: true,
          identity: { select: { email: true } },
          accountRoles: {
            orderBy: { assignedAt: 'asc' },
            select: { role: { select: { code: true, name: true } } },
          },
        },
      }),
      this.prisma.db.account.count({ where }),
      this.prisma.db.role.findMany({
        where: { scopeCode: 'platform' },
        orderBy: [{ name: 'asc' }, { code: 'asc' }],
        select: { code: true, name: true },
      }),
    ]);

    const accountIds = rows.map((row) => row.id);
    const lastLoginGroups = accountIds.length
      ? await this.prisma.db.authEvent.groupBy({
          by: ['accountId'],
          where: {
            accountId: { in: accountIds },
            eventType: 'login_success',
            scope: 'platform',
            success: true,
          },
          _max: { timestamp: true },
        })
      : [];
    const lastLoginByAccountId = new Map(
      lastLoginGroups.map((group) => [group.accountId, group._max.timestamp ?? null]),
    );

    return AdminStaffListResponseSchema.parse({
      staff: rows.map((account) => ({
        id: account.id,
        email: account.identity.email,
        roles: account.accountRoles
          .map((assignment) => ({
            code: assignment.role.code,
            name: assignment.role.name,
          }))
          .sort((left, right) => left.name.localeCompare(right.name)),
        status: account.accountStatusCode,
        createdAt: account.createdAt.toISOString(),
        lastLoginAt: lastLoginByAccountId.get(account.id)?.toISOString() ?? null,
      })),
      pagination: {
        page: query.page,
        pageSize: query.page_size,
        total,
        totalPages: Math.ceil(total / query.page_size),
      },
      filters: {
        roles: roleOptions,
        statuses: AdminStaffAccountStatusSchema.options,
      },
    });
  }

  /**
   * Enforces the durable platform permission required to view staff access posture.
   *
   * @param accountId - Verified platform account identifier from the JWT auth context.
   */
  private async requireStaffViewPermission(accountId: string): Promise<void> {
    const authorization = await this.authService.getAuthorizationContext(accountId);
    if (!authorization.permissions.includes('view:staff')) {
      throw new ForbiddenException('The view:staff permission is required');
    }
  }
}
