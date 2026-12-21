import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AdminProfileResponseSchema,
  AdminProfileUpdateSchema,
  MfaDisableSchema,
  MfaEnrollmentConfirmSchema,
  MfaEnrollmentConfirmResponseSchema,
  MfaEnrollmentStartResponseSchema,
  type AdminProfileResponse,
  type MfaEnrollmentConfirmResponse,
  type MfaEnrollmentStartResponse,
  type MfaStatus,
} from '@spareparts/contracts/admin';
import { generateULID } from '@spareparts/contracts';
import { AuthService } from '../../auth/auth.service';
import { AuditService } from '../../auth/audit.service';
import { PasswordService } from '../../infrastructure/password.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';
import {
  generateRecoveryCodes,
  generateTotpSecret,
  otpauthUri,
  verifyTotp,
} from '../../infrastructure/totp';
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
    private readonly auditService: AuditService,
    private readonly passwordService: PasswordService,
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
        where: { accountId: account.id, success: true, eventType: 'login_success' },
        orderBy: { timestamp: 'desc' },
        select: { timestamp: true },
      });
      const mfa = await this.loadMfaStatus(auth.identityId);
      return this.toResponse(account, lastLogin?.timestamp ?? null, mfa);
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
        where: { accountId: account.id, success: true, eventType: 'login_success' },
        orderBy: { timestamp: 'desc' },
        select: { timestamp: true },
      });
      const mfa = await this.loadMfaStatus(auth.identityId);
      return this.toResponse(
        { ...account, staffProfile: profile },
        lastLogin?.timestamp ?? null,
        mfa,
      );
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
    mfa: MfaStatus,
  ): AdminProfileResponse {
    const profile = account.staffProfile;
    const displayName =
      [profile?.firstName, profile?.middleName, profile?.lastName].filter(Boolean).join(' ') ||
      account.identity.email;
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
        mfa,
        updatedAt: profile?.updatedAt.toISOString() ?? null,
      },
    });
  }

  /**
   * Starts MFA enrollment: issues a fresh TOTP secret in `pending` state.
   *
   * @remarks
   * Re-starting replaces any unconfirmed secret; an already enabled
   * enrollment is left untouched until it is disabled with a valid code.
   */
  async startMfaEnrollment(auth: AuthContext): Promise<MfaEnrollmentStartResponse> {
    await this.requirePermission(auth, 'act:profile');
    const account = await this.prisma.db.account.findUnique({
      where: { id: auth.accountId },
      select: { scopeCode: true, identity: { select: { email: true } } },
    });
    if (!account || account.scopeCode !== 'platform') {
      throw new NotFoundException('Profile not found');
    }

    const secret = generateTotpSecret();
    await this.prisma.db.mfaEnrollment.upsert({
      where: { identityId: auth.identityId },
      create: { id: generateULID(), identityId: auth.identityId, secret, status: 'pending' },
      update: { secret, status: 'pending', confirmedAt: null, disabledAt: null },
    });

    return MfaEnrollmentStartResponseSchema.parse({
      secret,
      otpauthUri: otpauthUri({
        issuer: 'Spareparts Platform',
        account: account.identity.email,
        secret,
      }),
    });
  }

  /**
   * Confirms enrollment: activates MFA after the owner proves control of
   * the authenticator, then returns single-use recovery codes once.
   */
  async confirmMfaEnrollment(
    input: unknown,
    auth: AuthContext,
  ): Promise<MfaEnrollmentConfirmResponse> {
    await this.requirePermission(auth, 'act:profile');
    const parsed = MfaEnrollmentConfirmSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Invalid verification code');

    const enrollment = await this.prisma.db.mfaEnrollment.findFirst({
      where: { identityId: auth.identityId, status: 'pending' },
    });
    if (!enrollment || !verifyTotp(parsed.data.code, enrollment.secret)) {
      throw new BadRequestException('Invalid verification code');
    }

    const codes = generateRecoveryCodes();
    const hashes = await Promise.all(codes.map((code) => this.passwordService.hashPassword(code)));
    // Interactive form required: batch-form transactions are re-dispatched
    // per element by the auth-context extension and are not atomic (ACC-013).
    await this.prisma.db.$transaction(async (tx) => {
      await tx.mfaEnrollment.update({
        where: { id: enrollment.id },
        data: { status: 'enabled', confirmedAt: new Date() },
      });
      await tx.mfaRecoveryCode.deleteMany({ where: { identityId: auth.identityId } });
      await tx.mfaRecoveryCode.createMany({
        data: hashes.map((credential) => ({
          id: generateULID(),
          identityId: auth.identityId,
          codeHash: credential.hash,
        })),
      });
    });
    await this.auditService.recordAuthSuccess({
      identityId: auth.identityId,
      accountId: auth.accountId,
      eventType: 'mfa_enroll',
      scope: 'platform',
    });

    return MfaEnrollmentConfirmResponseSchema.parse({ enabled: true, recoveryCodes: codes });
  }

  /**
   * Disables MFA after the owner supplies a current authenticator or
   * recovery code. Recovery codes are destroyed with the enrollment.
   */
  async disableMfa(input: unknown, auth: AuthContext): Promise<{ success: true }> {
    await this.requirePermission(auth, 'act:profile');
    const parsed = MfaDisableSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Invalid verification code');

    const enrollment = await this.prisma.db.mfaEnrollment.findFirst({
      where: { identityId: auth.identityId, status: 'enabled' },
    });
    if (!enrollment) throw new NotFoundException('MFA is not enabled');

    let verified = verifyTotp(parsed.data.code, enrollment.secret);
    if (!verified) {
      const codes = await this.prisma.db.mfaRecoveryCode.findMany({
        where: { identityId: auth.identityId, usedAt: null },
      });
      for (const code of codes) {
        if (await this.passwordService.verifyPassword(parsed.data.code, code.codeHash)) {
          verified = true;
          break;
        }
      }
    }
    if (!verified) throw new BadRequestException('Invalid verification code');

    await this.prisma.db.$transaction(async (tx) => {
      await tx.mfaEnrollment.update({
        where: { id: enrollment.id },
        data: { status: 'disabled', disabledAt: new Date() },
      });
      await tx.mfaRecoveryCode.deleteMany({ where: { identityId: auth.identityId } });
    });
    await this.auditService.recordAuthSuccess({
      identityId: auth.identityId,
      accountId: auth.accountId,
      eventType: 'mfa_disable',
      scope: 'platform',
    });
    return { success: true };
  }

  private async loadMfaStatus(identityId: string): Promise<MfaStatus> {
    const enrollment = await this.prisma.db.mfaEnrollment.findFirst({
      where: { identityId, status: 'enabled' },
      select: { confirmedAt: true },
    });
    const recoveryCodesRemaining = enrollment
      ? await this.prisma.db.mfaRecoveryCode.count({
          where: { identityId, usedAt: null },
        })
      : 0;
    return {
      enabled: enrollment !== null,
      confirmedAt: enrollment?.confirmedAt?.toISOString() ?? null,
      recoveryCodesRemaining,
    };
  }

  private async requirePermission(auth: AuthContext, permission: string): Promise<void> {
    if (auth.scope !== 'platform') throw new ForbiddenException('Platform context is required');
    const authorization = await this.authService.getAuthorizationContext(auth.accountId);
    if (!authorization.permissions.includes(permission)) {
      throw new ForbiddenException(`The ${permission} permission is required`);
    }
  }
}
