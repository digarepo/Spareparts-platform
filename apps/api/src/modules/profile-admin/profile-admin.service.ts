import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AdminProfileResponseSchema,
  AdminProfileUpdateSchema,
  type AdminProfileResponse,
} from '@spareparts/contracts/admin';
import { AuthService } from '../../auth/auth.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';
import type { Prisma } from '@prisma/client';

/**
 * Self-service staff profile boundary.
 *
 * @remarks
 * Reads and writes are owner-scoped: the profile row belongs to the
 * authenticated platform account, enforced both here and by RLS
 * (`account_id = app.account_id`). Roles, email, and account status are
 * read-only echoes — never mutated through this surface.
 */
@Injectable()
export class ProfileAdminService {
  constructor(
    private readonly authService: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  async getProfile(auth: AuthContext): Promise<AdminProfileResponse> {
    await this.requirePermission(auth, 'view:profile');
    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const account = await tx.account.findUnique({
        where: { id: auth.accountId },
        select: {
          id: true,
          identity: { select: { email: true } },
          staffProfile: true,
          accountRoles: { select: { role: { select: { code: true, name: true } } } },
        },
      });
      if (!account) throw new NotFoundException('Profile not found');
      const lastLogin = await tx.authEvent.findFirst({
        where: { accountId: account.id, success: true, eventType: { contains: 'sign_in' } },
        orderBy: { timestamp: 'desc' },
        select: { timestamp: true },
      });
      return this.toResponse(account, lastLogin?.timestamp ?? null);
    });
  }

  async updateProfile(input: unknown, auth: AuthContext): Promise<AdminProfileResponse> {
    await this.requirePermission(auth, 'act:profile');
    const parsed = AdminProfileUpdateSchema.safeParse(input);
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
      if (!account || account.scopeCode !== 'platform') {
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
        where: { accountId: account.id, success: true, eventType: { contains: 'sign_in' } },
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
  ): AdminProfileResponse {
    const profile = account.staffProfile;
    const displayName =
      [profile?.firstName, profile?.middleName, profile?.lastName]
        .filter(Boolean)
        .join(' ') || account.identity.email;
    return AdminProfileResponseSchema.parse({
      profile: {
        accountId: account.id,
        email: account.identity.email,
        firstName: profile?.firstName ?? null,
        middleName: profile?.middleName ?? null,
        lastName: profile?.lastName ?? null,
        phone: profile?.phone ?? null,
        jobTitle: profile?.jobTitle ?? null,
        displayName,
        roles: account.accountRoles.map((entry) => entry.role),
        lastLoginAt: lastLoginAt?.toISOString() ?? null,
        updatedAt: profile?.updatedAt.toISOString() ?? null,
      },
    });
  }

  private async requirePermission(auth: AuthContext, permission: string): Promise<void> {
    if (auth.scope !== 'platform') throw new ForbiddenException('Platform context is required');
    const authorization = await this.authService.getAuthorizationContext(auth.accountId);
    if (!authorization.permissions.includes(permission)) {
      throw new ForbiddenException(`The ${permission} permission is required`);
    }
  }
}
