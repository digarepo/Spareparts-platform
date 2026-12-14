import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  TenantProfileResponseSchema,
  TenantProfileUpdateSchema,
  type TenantProfileResponse,
} from '@spareparts/contracts/tenant';
import { AuthService } from '../../auth/auth.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';
import type { Prisma } from '@prisma/client';

/**
 * Self-service personal profile boundary for tenant staff members.
 *
 * @remarks
 * Owner-scoped reads and writes: the profile row belongs to the authenticated
 * tenant account, enforced here and by RLS owner policies on staff_profiles.
 * Roles and email are read-only echoes, never mutated through this surface.
 */
@Injectable()
export class TenantProfileService {
  constructor(
    private readonly authService: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  async getProfile(auth: AuthContext): Promise<TenantProfileResponse> {
    await this.requirePermission(auth, 'view:profile');
    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const account = await tx.account.findUnique({
        where: { id: auth.accountId },
        select: {
          id: true,
          scopeCode: true,
          identity: { select: { email: true } },
          staffProfile: true,
          accountRoles: { select: { role: { select: { code: true, name: true } } } },
        },
      });
      if (!account || account.scopeCode !== 'tenant') {
        throw new NotFoundException('Profile not found');
      }
      const lastLogin = await tx.authEvent.findFirst({
        where: { accountId: account.id, success: true, eventType: 'login_success' },
        orderBy: { timestamp: 'desc' },
        select: { timestamp: true },
      });
      return this.toResponse(account, lastLogin?.timestamp ?? null);
    });
  }

  async updateProfile(input: unknown, auth: AuthContext): Promise<TenantProfileResponse> {
    await this.requirePermission(auth, 'act:profile');
    const parsed = TenantProfileUpdateSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Invalid profile update');

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const account = await tx.account.findUnique({
        where: { id: auth.accountId },
        select: {
          id: true,
          scopeCode: true,
          identity: { select: { email: true } },
          accountRoles: { select: { role: { select: { code: true, name: true } } } },
        },
      });
      if (!account || account.scopeCode !== 'tenant') {
        throw new NotFoundException('Profile not found');
      }
      const data = parsed.data;
      const profile = await tx.staffProfile.upsert({
        where: { accountId: account.id },
        create: {
          accountId: account.id,
          firstName: data.firstName ?? null,
          middleName: data.middleName ?? null,
          lastName: data.lastName ?? null,
          phone: data.phone ?? null,
          jobTitle: data.jobTitle ?? null,
        },
        update: {
          ...(data.firstName !== undefined ? { firstName: data.firstName } : {}),
          ...(data.middleName !== undefined ? { middleName: data.middleName } : {}),
          ...(data.lastName !== undefined ? { lastName: data.lastName } : {}),
          ...(data.phone !== undefined ? { phone: data.phone } : {}),
          ...(data.jobTitle !== undefined ? { jobTitle: data.jobTitle } : {}),
        },
      });
      const lastLogin = await tx.authEvent.findFirst({
        where: { accountId: account.id, success: true, eventType: 'login_success' },
        orderBy: { timestamp: 'desc' },
        select: { timestamp: true },
      });
      return this.toResponse({ ...account, staffProfile: profile }, lastLogin?.timestamp ?? null);
    });
  }

  private toResponse(
    account: {
      id: string;
      identity: { email: string };
      staffProfile: {
        firstName: string | null;
        middleName: string | null;
        lastName: string | null;
        phone: string | null;
        jobTitle: string | null;
        updatedAt: Date;
      } | null;
      accountRoles: { role: { code: string; name: string } }[];
    },
    lastLoginAt: Date | null,
  ): TenantProfileResponse {
    const profile = account.staffProfile;
    const displayName =
      [profile?.firstName, profile?.middleName, profile?.lastName].filter(Boolean).join(' ') ||
      account.identity.email;
    return TenantProfileResponseSchema.parse({
      profile: {
        accountId: account.id,
        email: account.identity.email,
        firstName: profile?.firstName ?? null,
        middleName: profile?.middleName ?? null,
        lastName: profile?.lastName ?? null,
        phone: profile?.phone ?? null,
        jobTitle: profile?.jobTitle ?? null,
        displayName,
        roles: account.accountRoles.map((assignment) => ({
          code: assignment.role.code,
          name: assignment.role.name,
        })),
        lastLoginAt: lastLoginAt?.toISOString() ?? null,
        updatedAt: profile?.updatedAt?.toISOString() ?? null,
      },
    });
  }

  private async requirePermission(auth: AuthContext, permission: string): Promise<void> {
    if (auth.scope !== 'tenant') throw new ForbiddenException('Tenant context is required');
    const authorization = await this.authService.getAuthorizationContext(auth.accountId);
    if (!authorization.permissions.includes(permission)) {
      throw new ForbiddenException(`The ${permission} permission is required`);
    }
  }
}
