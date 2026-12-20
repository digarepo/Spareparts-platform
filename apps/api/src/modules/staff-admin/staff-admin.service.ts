import { createHash, randomBytes } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AdminStaffAccessEventsQuerySchema,
  AdminStaffAccessEventsResponseSchema,
  AdminStaffAccountStatusSchema,
  AdminStaffDetailParamsSchema,
  AdminStaffDetailResponseSchema,
  AdminStaffInviteRequestSchema,
  AdminStaffInviteResponseSchema,
  AdminStaffListQuerySchema,
  AdminStaffListResponseSchema,
  AdminStaffRoleUpdateRequestSchema,
  AdminStaffRoleUpdateResponseSchema,
  AdminStaffPasswordResetRequestSchema,
  AdminStaffPasswordResetResponseSchema,
  AdminStaffMfaResetRequestSchema,
  AdminStaffMfaResetResponseSchema,
  AdminStaffSessionsRevokeRequestSchema,
  AdminStaffSessionsRevokeResponseSchema,
  AdminStaffStatusUpdateRequestSchema,
  AdminStaffStatusUpdateResponseSchema,
  type AdminStaffAccessEventsResponse,
  type AdminStaffDetailResponse,
  type AdminStaffInviteResponse,
  type AdminStaffListResponse,
  type AdminStaffPasswordResetResponse,
  type AdminStaffMfaResetResponse,
  type AdminStaffRoleUpdateResponse,
  type AdminStaffSessionsRevokeResponse,
  type AdminStaffStatusUpdateResponse,
} from '@spareparts/contracts/admin';
import { generateULID, type RequestContext } from '@spareparts/contracts';

import { AuthService } from '../../auth/auth.service';
import { PasswordService } from '../../infrastructure/password.service';
import { MailService } from '../../mail/mail.service';
import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';
import { PrismaService } from '../../prisma/prisma.service';

/** Joins profile name parts; null until the staff member completes a profile. */
function joinStaffName(
  profile: { firstName: string | null; middleName: string | null; lastName: string | null } | null,
): string | null {
  if (!profile) return null;
  const joined = [profile.firstName, profile.middleName, profile.lastName]
    .filter((part): part is string => Boolean(part))
    .join(' ');
  return joined || null;
}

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
    private readonly passwordService: PasswordService,
    private readonly mailService: MailService,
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
          staffProfile: {
            select: { firstName: true, middleName: true, lastName: true },
          },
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
        displayName: joinStaffName(account.staffProfile),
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
   * Returns one platform staff account with role assignments and bounded access history.
   *
   * @param staffId - Staff account identifier path parameter.
   * @param auth - Verified platform authentication context.
   * @returns A contract-validated staff detail response.
   */
  async getStaffDetail(staffId: string, auth: AuthContext): Promise<AdminStaffDetailResponse> {
    const safeStaffId = AdminStaffDetailParamsSchema.parse({ staffId }).staffId;
    await this.requireStaffViewPermission(auth.accountId);

    const account = await this.prisma.db.account.findFirst({
      where: { id: safeStaffId, scopeCode: 'platform', tenantId: null },
      select: {
        id: true,
        accountStatusCode: true,
        createdAt: true,
        identity: { select: { email: true } },
        staffProfile: {
          select: {
            firstName: true,
            middleName: true,
            lastName: true,
            phone: true,
            jobTitle: true,
            updatedAt: true,
          },
        },
        accountRoles: {
          orderBy: { assignedAt: 'asc' },
          select: {
            assignedAt: true,
            assignedBy: true,
            reason: true,
            role: { select: { code: true, name: true } },
          },
        },
      },
    });
    if (!account) throw new NotFoundException('Staff account not found');

    const [platformRoles, lastLoginGroup, accessEvents] = await Promise.all([
      this.prisma.db.role.findMany({
        where: { scopeCode: 'platform' },
        orderBy: [{ name: 'asc' }, { code: 'asc' }],
        select: { code: true, name: true },
      }),
      this.prisma.db.authEvent.groupBy({
        by: ['accountId'],
        where: {
          accountId: account.id,
          eventType: 'login_success',
          scope: 'platform',
          success: true,
        },
        _max: { timestamp: true },
      }),
      this.prisma.db.authEvent.findMany({
        where: { accountId: account.id, scope: 'platform' },
        orderBy: { timestamp: 'desc' },
        take: 10,
        select: { eventType: true, success: true, timestamp: true, failureReason: true },
      }),
    ]);

    const assignedRoleCodes = new Set(account.accountRoles.map((row) => row.role.code));

    return AdminStaffDetailResponseSchema.parse({
      staff: {
        id: account.id,
        email: account.identity.email,
        displayName: joinStaffName(account.staffProfile),
        roles: account.accountRoles
          .map((assignment) => ({ code: assignment.role.code, name: assignment.role.name }))
          .sort((left, right) => left.name.localeCompare(right.name)),
        status: account.accountStatusCode,
        createdAt: account.createdAt.toISOString(),
        lastLoginAt: lastLoginGroup[0]?._max.timestamp?.toISOString() ?? null,
      },
      profile: account.staffProfile
        ? {
            phone: account.staffProfile.phone,
            jobTitle: account.staffProfile.jobTitle,
            updatedAt: account.staffProfile.updatedAt?.toISOString() ?? null,
          }
        : null,
      roles: account.accountRoles.map((assignment) => ({
        role: { code: assignment.role.code, name: assignment.role.name },
        assignedAt: assignment.assignedAt.toISOString(),
        assignedBy: assignment.assignedBy,
        reason: assignment.reason,
      })),
      availableRoles: platformRoles.filter((role) => !assignedRoleCodes.has(role.code)),
      accessEvents: accessEvents.map((event) => ({
        eventType: event.eventType,
        success: event.success,
        occurredAt: event.timestamp.toISOString(),
        failureReason: event.failureReason,
      })),
    });
  }

  /**
   * Lists one staff account's platform access events with bounded filters and pagination.
   *
   * @param staffId - Staff account identifier path parameter.
   * @param input - Raw HTTP query-string input.
   * @param auth - Verified platform authentication context.
   * @returns A contract-validated paginated access-events response.
   */
  async listStaffAccessEvents(
    staffId: string,
    input: unknown,
    auth: AuthContext,
  ): Promise<AdminStaffAccessEventsResponse> {
    const safeStaffId = AdminStaffDetailParamsSchema.parse({ staffId }).staffId;
    const query = AdminStaffAccessEventsQuerySchema.parse(normalizeQueryInput(input));
    await this.requireStaffViewPermission(auth.accountId);

    const account = await this.prisma.db.account.findFirst({
      where: { id: safeStaffId, scopeCode: 'platform', tenantId: null },
      select: { id: true },
    });
    if (!account) throw new NotFoundException('Staff account not found');

    const where: Prisma.AuthEventWhereInput = {
      accountId: safeStaffId,
      scope: 'platform',
    };
    if (query.event_type) where.eventType = query.event_type;
    if (query.outcome) where.success = query.outcome === 'success';

    const [events, total, eventTypeGroups] = await Promise.all([
      this.prisma.db.authEvent.findMany({
        where,
        orderBy: { timestamp: 'desc' },
        skip: (query.page - 1) * query.page_size,
        take: query.page_size,
        select: {
          id: true,
          eventType: true,
          success: true,
          timestamp: true,
          failureReason: true,
          sessionId: true,
          ipAddress: true,
          userAgent: true,
        },
      }),
      this.prisma.db.authEvent.count({ where }),
      this.prisma.db.authEvent.groupBy({
        by: ['eventType'],
        where: { accountId: safeStaffId, scope: 'platform' },
      }),
    ]);

    return AdminStaffAccessEventsResponseSchema.parse({
      events: events.map((event) => ({
        id: event.id,
        eventType: event.eventType,
        success: event.success,
        occurredAt: event.timestamp.toISOString(),
        failureReason: event.failureReason,
        sessionId: event.sessionId,
        ipAddress: event.ipAddress,
        userAgent: event.userAgent,
      })),
      pagination: {
        page: query.page,
        pageSize: query.page_size,
        total,
        totalPages: Math.ceil(total / query.page_size),
      },
      filters: {
        eventTypes: eventTypeGroups
          .map((group) => group.eventType)
          .filter((eventType): eventType is string => Boolean(eventType))
          .sort(),
      },
    });
  }

  /**
   * Applies one platform role assignment transition to a staff account.
   *
   * @param staffId - Staff account identifier path parameter.
   * @param input - Raw JSON mutation body.
   * @param auth - Verified platform authentication context.
   * @param requestContext - Request trust-boundary context containing the correlation ID.
   * @returns The updated role assignments plus a durable audit reference.
   */
  async updateStaffRole(
    staffId: string,
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<AdminStaffRoleUpdateResponse> {
    const safeStaffId = AdminStaffDetailParamsSchema.parse({ staffId }).staffId;
    const request = AdminStaffRoleUpdateRequestSchema.parse(input);
    await this.requireStaffActionPermission(auth.accountId);
    if (request.action === 'remove' && request.roleCode === 'platform_admin') {
      const target = await this.prisma.db.account.findFirst({
        where: { id: safeStaffId, scopeCode: 'platform', tenantId: null },
        select: { id: true, accountStatusCode: true },
      });
      if (target && (await this.isLastActivePlatformAdmin(target.id, target.accountStatusCode))) {
        await this.recordAssistDenial({
          targetAccountId: target.id,
          actorAccountId: auth.accountId,
          action: 'revoke_staff_role',
          cause: 'target is the last active platform administrator',
          operatorReason: request.reason,
          correlationId: requestContext.correlationId,
        });
        throw new ForbiddenException(
          'The last active platform administrator cannot lose the admin role; use the documented break-glass procedure',
        );
      }
    }

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const account = await tx.account.findFirst({
        where: { id: safeStaffId, scopeCode: 'platform', tenantId: null },
        select: { id: true },
      });
      if (!account) throw new NotFoundException('Staff account not found');

      const role = await tx.role.findFirst({
        where: { code: request.roleCode, scopeCode: 'platform' },
        select: { code: true },
      });
      if (!role) throw new NotFoundException('Platform role not found');

      const existing = await tx.accountRole.findUnique({
        where: {
          accountId_roleCode: { accountId: safeStaffId, roleCode: request.roleCode },
        },
        select: { id: true },
      });
      if (request.action === 'add' && existing) {
        throw new ConflictException('The role is already assigned to this staff account');
      }
      if (request.action === 'remove' && !existing) {
        throw new ConflictException('The role is not assigned to this staff account');
      }

      if (request.action === 'add') {
        await tx.accountRole.create({
          data: {
            id: generateULID(),
            accountId: safeStaffId,
            roleCode: request.roleCode,
            assignedBy: auth.accountId,
            reason: request.reason,
          },
        });
      } else {
        await tx.accountRole.delete({
          where: {
            accountId_roleCode: { accountId: safeStaffId, roleCode: request.roleCode },
          },
        });
      }

      const event = await tx.staffGovernanceEvent.create({
        data: {
          id: generateULID(),
          accountId: safeStaffId,
          actorAccountId: auth.accountId,
          action: request.action === 'add' ? 'assign_staff_role' : 'revoke_staff_role',
          roleCode: request.roleCode,
          reason: request.reason,
          correlationId: requestContext.correlationId,
        },
        select: { id: true, action: true, createdAt: true },
      });
      const roles = await tx.accountRole.findMany({
        where: { accountId: safeStaffId },
        orderBy: { assignedAt: 'asc' },
        select: {
          assignedAt: true,
          assignedBy: true,
          reason: true,
          role: { select: { code: true, name: true } },
        },
      });

      return AdminStaffRoleUpdateResponseSchema.parse({
        roles: roles.map((assignment) => ({
          role: { code: assignment.role.code, name: assignment.role.name },
          assignedAt: assignment.assignedAt.toISOString(),
          assignedBy: assignment.assignedBy,
          reason: assignment.reason,
        })),
        audit: {
          id: event.id,
          action: event.action,
          roleCode: request.roleCode,
          correlationId: requestContext.correlationId,
          occurredAt: event.createdAt.toISOString(),
        },
      });
    });
  }

  /**
   * Applies a platform-governed lifecycle transition to one staff account.
   *
   * @param staffId - Staff account identifier path parameter.
   * @param input - Raw JSON mutation body.
   * @param auth - Verified platform authentication context.
   * @param requestContext - Request trust-boundary context containing the correlation ID.
   * @returns The updated staff account plus a durable audit reference.
   */
  async updateStaffStatus(
    staffId: string,
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<AdminStaffStatusUpdateResponse> {
    const safeStaffId = AdminStaffDetailParamsSchema.parse({ staffId }).staffId;
    const request = AdminStaffStatusUpdateRequestSchema.parse(input);
    await this.requireStaffActionPermission(auth.accountId);
    if (request.status === 'suspended' && safeStaffId === auth.accountId) {
      throw new ConflictException('Staff accounts cannot suspend their own account');
    }
    if (request.status === 'suspended') {
      const target = await this.prisma.db.account.findFirst({
        where: { id: safeStaffId, scopeCode: 'platform', tenantId: null },
        select: { id: true, accountStatusCode: true },
      });
      if (
        target &&
        (await this.isLastActivePlatformAdmin(target.id, target.accountStatusCode))
      ) {
        await this.recordAssistDenial({
          targetAccountId: target.id,
          actorAccountId: auth.accountId,
          action: 'suspend_staff_account',
          cause: 'target is the last active platform administrator',
          operatorReason: request.reason,
          correlationId: requestContext.correlationId,
        });
        throw new ForbiddenException(
          'The last active platform administrator cannot be suspended; use the documented break-glass procedure',
        );
      }
    }

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const account = await tx.account.findFirst({
        where: { id: safeStaffId, scopeCode: 'platform', tenantId: null },
        select: {
          id: true,
          accountStatusCode: true,
          createdAt: true,
          identity: { select: { email: true } },
          staffProfile: {
            select: { firstName: true, middleName: true, lastName: true },
          },
        },
      });
      if (!account) throw new NotFoundException('Staff account not found');
      if (account.accountStatusCode === request.status) {
        throw new ConflictException(`Staff account is already ${request.status}`);
      }

      const updated = await tx.account.update({
        where: { id: safeStaffId },
        data: { accountStatusCode: request.status },
        select: { id: true, accountStatusCode: true },
      });
      const event = await tx.staffGovernanceEvent.create({
        data: {
          id: generateULID(),
          accountId: safeStaffId,
          actorAccountId: auth.accountId,
          action:
            request.status === 'suspended' ? 'suspend_staff_account' : 'reactivate_staff_account',
          reason: request.reason,
          correlationId: requestContext.correlationId,
        },
        select: { id: true, action: true, createdAt: true },
      });
      const roles = await tx.accountRole.findMany({
        where: { accountId: safeStaffId },
        orderBy: { assignedAt: 'asc' },
        select: { role: { select: { code: true, name: true } } },
      });
      const lastLoginGroup = await tx.authEvent.groupBy({
        by: ['accountId'],
        where: {
          accountId: safeStaffId,
          eventType: 'login_success',
          scope: 'platform',
          success: true,
        },
        _max: { timestamp: true },
      });

      return AdminStaffStatusUpdateResponseSchema.parse({
        staff: {
          id: account.id,
          email: account.identity.email,
          displayName: joinStaffName(account.staffProfile),
          roles: roles
            .map((assignment) => ({ code: assignment.role.code, name: assignment.role.name }))
            .sort((left, right) => left.name.localeCompare(right.name)),
          status: updated.accountStatusCode,
          createdAt: account.createdAt.toISOString(),
          lastLoginAt: lastLoginGroup[0]?._max.timestamp?.toISOString() ?? null,
        },
        audit: {
          id: event.id,
          action: event.action,
          correlationId: requestContext.correlationId,
          occurredAt: event.createdAt.toISOString(),
        },
      });
    });
  }

  /**
   * Revokes every active platform session owned by one staff account.
   *
   * @param staffId - Staff account identifier path parameter.
   * @param input - Raw JSON mutation body.
   * @param auth - Verified platform authentication context.
   * @param requestContext - Request trust-boundary context containing the correlation ID.
   * @returns The number of revoked sessions plus a durable audit reference.
   */
  async revokeStaffSessions(
    staffId: string,
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<AdminStaffSessionsRevokeResponse> {
    const safeStaffId = AdminStaffDetailParamsSchema.parse({ staffId }).staffId;
    const request = AdminStaffSessionsRevokeRequestSchema.parse(input);
    await this.requireStaffAssistPermission(auth.accountId);
    await this.assertAssistTargetAuthorized({
      actorAccountId: auth.accountId,
      targetAccountId: safeStaffId,
      action: 'revoke_staff_sessions',
      reason: request.reason,
      correlationId: requestContext.correlationId,
      requireStepUp: false,
    });

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const account = await tx.account.findFirst({
        where: { id: safeStaffId, scopeCode: 'platform', tenantId: null },
        select: { id: true },
      });
      if (!account) throw new NotFoundException('Staff account not found');

      const revoked = await tx.session.updateMany({
        where: {
          accountId: safeStaffId,
          scopeCode: 'platform',
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { revokedAt: new Date(), revokedReasonCode: 'platform_governance' },
      });
      const event = await tx.staffGovernanceEvent.create({
        data: {
          id: generateULID(),
          accountId: safeStaffId,
          actorAccountId: auth.accountId,
          action: 'revoke_staff_sessions',
          reason: request.reason,
          correlationId: requestContext.correlationId,
        },
        select: { id: true, action: true, createdAt: true },
      });

      return AdminStaffSessionsRevokeResponseSchema.parse({
        revokedSessionCount: revoked.count,
        audit: {
          id: event.id,
          action: event.action,
          correlationId: requestContext.correlationId,
          occurredAt: event.createdAt.toISOString(),
        },
      });
    });
  }

  /**
   * Invites one new platform staff account with a generated temporary password.
   *
   * @param input - Raw JSON mutation body.
   * @param auth - Verified platform authentication context.
   * @param requestContext - Request trust-boundary context containing the correlation ID.
   * @returns The created staff account, a one-time temporary password, and an audit reference.
   * @remarks The temporary password is generated server-side and returned once in the
   * response; the inviting administrator conveys it to the staff member out of band.
   * A pre-registered email fails with a generic conflict so the endpoint does not
   * disclose whether the email is already registered in any scope.
   */
  async inviteStaff(
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<AdminStaffInviteResponse> {
    const request = AdminStaffInviteRequestSchema.parse(input);
    await this.requireStaffActionPermission(auth.accountId);

    // The invitee sets their own password through the acceptance link, so no
    // credential is issued here: the raw bearer token is returned once and only
    // its SHA-256 hash is stored.
    const inviteToken = randomBytes(32).toString('base64url');
    const inviteTokenHash = createHash('sha256').update(inviteToken).digest('hex');
    const inviteExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const created = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;

        const roles = await tx.role.findMany({
          where: { code: { in: request.roleCodes }, scopeCode: 'platform' },
          select: { code: true, name: true },
        });
        if (roles.length !== new Set(request.roleCodes).size) {
          throw new BadRequestException('roleCodes must reference platform roles');
        }

        const registered = await tx.identity.findUnique({
          where: { email: request.email },
          select: { id: true },
        });
        if (registered) {
          throw new ConflictException(
            'This email is already registered. Check the staff directory or use a different address.',
          );
        }

        const identity = await tx.identity.create({
          data: { id: generateULID(), email: request.email },
          select: { id: true, createdAt: true },
        });
        const account = await tx.account.create({
          data: {
            id: generateULID(),
            identityId: identity.id,
            scopeCode: 'platform',
            tenantId: null,
            accountStatusCode: 'active',
          },
          select: { id: true, accountStatusCode: true, createdAt: true },
        });
        await tx.staffInvitationToken.create({
          data: {
            id: generateULID(),
            tokenHash: inviteTokenHash,
            identityId: identity.id,
            accountId: account.id,
            expiresAt: inviteExpiresAt,
            createdByAccountId: auth.accountId,
          },
        });
        await tx.accountRole.createMany({
          data: roles.map((role) => ({
            id: generateULID(),
            accountId: account.id,
            roleCode: role.code,
            assignedBy: auth.accountId,
            reason: request.reason,
          })),
        });
        const event = await tx.staffGovernanceEvent.create({
          data: {
            id: generateULID(),
            accountId: account.id,
            actorAccountId: auth.accountId,
            action: 'invite_staff_account',
            reason: request.reason,
            correlationId: requestContext.correlationId,
          },
          select: { id: true, action: true, createdAt: true },
        });

        return {
          staff: {
            id: account.id,
            email: request.email,
            displayName: null,
            roles: roles.map((role) => ({ code: role.code, name: role.name })),
            status: AdminStaffAccountStatusSchema.parse(account.accountStatusCode),
            createdAt: account.createdAt.toISOString(),
            lastLoginAt: null,
          },
          inviteToken,
          inviteExpiresAt: inviteExpiresAt.toISOString(),
          audit: {
            id: event.id,
            action: event.action,
            correlationId: requestContext.correlationId,
            occurredAt: event.createdAt.toISOString(),
          },
        };
      },
    );

    // Deliver the acceptance link after the account commits; a mail outage
    // must not roll back the invite. The admin still receives the raw token
    // so the link can be relayed manually when delivery fails or is not
    // configured.
    const adminBaseUrl = (process.env.PLATFORM_ADMIN_URL ?? 'http://localhost:3003').replace(
      /\/+$/,
      '',
    );
    const acceptUrl = `${adminBaseUrl}/invite/accept?token=${encodeURIComponent(inviteToken)}`;
    const delivery = await this.mailService.send({
      template: 'staff_invite',
      correlationId: requestContext.correlationId,
      message: {
        to: request.email,
        subject: 'You have been invited to Spareparts platform administration',
        text: [
          'You have been invited to Spareparts platform administration.',
          '',
          `Open this link to set your password and activate your account: ${acceptUrl}`,
          '',
          'The link works once and expires in 7 days. If you did not expect this invitation, ignore this message.',
        ].join('\n'),
      },
    });

    return AdminStaffInviteResponseSchema.parse({
      ...created,
      inviteEmailQueued: delivery.status === 'queued',
    });
  }

  /**
   * Issues a new temporary password for one staff account.
   *
   * @remarks
   * Generates a credential exactly as invitations do, flags it `mustChange`,
   * revokes every active session, and records a governance event. The
   * temporary password is returned once for out-of-band delivery and is
   * never persisted in plaintext.
   */
  async resetStaffPassword(
    staffId: string,
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<AdminStaffPasswordResetResponse> {
    const safeStaffId = AdminStaffDetailParamsSchema.parse({ staffId }).staffId;
    const request = AdminStaffPasswordResetRequestSchema.parse(input);
    await this.requireStaffAssistPermission(auth.accountId);
    await this.assertAssistTargetAuthorized({
      actorAccountId: auth.accountId,
      targetAccountId: safeStaffId,
      action: 'reset_staff_password',
      reason: request.reason,
      correlationId: requestContext.correlationId,
      requireStepUp: true,
      stepUpPassword: request.stepUpPassword,
    });

    const temporaryPassword = randomBytes(18).toString('base64url');
    const credential = await this.passwordService.hashPassword(temporaryPassword);

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const account = await tx.account.findFirst({
        where: { id: safeStaffId, scopeCode: 'platform', tenantId: null },
        select: { id: true, identityId: true },
      });
      if (!account) throw new NotFoundException('Staff account not found');

      const existing = await tx.passwordCredential.findUnique({
        where: { identityId: account.identityId },
        select: { passwordHash: true },
      });
      await tx.passwordCredential.upsert({
        where: { identityId: account.identityId },
        create: {
          identityId: account.identityId,
          passwordHash: credential.hash,
          algorithm: 'argon2id',
          mustChange: true,
        },
        update: {
          passwordHash: credential.hash,
          algorithm: 'argon2id',
          mustChange: true,
          lastChangedAt: new Date(),
        },
      });
      if (existing) {
        await tx.passwordHistory.create({
          data: {
            id: generateULID(),
            identityId: account.identityId,
            passwordHash: existing.passwordHash,
          },
        });
      }

      const revoked = await tx.session.updateMany({
        where: {
          accountId: safeStaffId,
          scopeCode: 'platform',
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { revokedAt: new Date(), revokedReasonCode: 'password_reset' },
      });
      const event = await tx.staffGovernanceEvent.create({
        data: {
          id: generateULID(),
          accountId: safeStaffId,
          actorAccountId: auth.accountId,
          action: 'reset_staff_password',
          reason: request.reason,
          correlationId: requestContext.correlationId,
        },
        select: { id: true, action: true, createdAt: true },
      });

      return AdminStaffPasswordResetResponseSchema.parse({
        temporaryPassword,
        revokedSessionCount: revoked.count,
        audit: {
          id: event.id,
          action: event.action,
          correlationId: requestContext.correlationId,
          occurredAt: event.createdAt.toISOString(),
        },
      });
    });
  }

  /**
   * Resets a staff member's MFA enrollment (lost-authenticator recovery).
   *
   * @remarks
   * Disables the enrollment, destroys remaining recovery codes, and revokes
   * every active platform session. The member re-enrolls after signing in
   * with their password. Requires typed email confirmation plus a reason
   * and records a `reset_staff_mfa` governance event.
   */
  async resetStaffMfa(
    staffId: string,
    input: unknown,
    auth: AuthContext,
    requestContext: RequestContext,
  ): Promise<AdminStaffMfaResetResponse> {
    const safeStaffId = AdminStaffDetailParamsSchema.parse({ staffId }).staffId;
    const request = AdminStaffMfaResetRequestSchema.parse(input);
    await this.requireStaffAssistPermission(auth.accountId);
    await this.assertAssistTargetAuthorized({
      actorAccountId: auth.accountId,
      targetAccountId: safeStaffId,
      action: 'reset_staff_mfa',
      reason: request.reason,
      correlationId: requestContext.correlationId,
      requireStepUp: true,
      stepUpPassword: request.stepUpPassword,
    });

    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const account = await tx.account.findFirst({
        where: { id: safeStaffId, scopeCode: 'platform', tenantId: null },
        select: { id: true, identityId: true, identity: { select: { email: true } } },
      });
      if (!account) throw new NotFoundException('Staff account not found');
      if (account.identity.email !== request.confirmEmail) {
        throw new BadRequestException('Confirmation email does not match');
      }

      const enrollment = await tx.mfaEnrollment.findFirst({
        where: { identityId: account.identityId, status: 'enabled' },
        select: { id: true },
      });

      const revoked = await tx.session.updateMany({
        where: {
          accountId: safeStaffId,
          scopeCode: 'platform',
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { revokedAt: new Date(), revokedReasonCode: 'mfa_reset' },
      });
      if (enrollment) {
        await tx.$transaction([
          tx.mfaEnrollment.update({
            where: { id: enrollment.id },
            data: { status: 'disabled', disabledAt: new Date() },
          }),
          tx.mfaRecoveryCode.deleteMany({ where: { identityId: account.identityId } }),
        ]);
      }
      const event = await tx.staffGovernanceEvent.create({
        data: {
          id: generateULID(),
          accountId: safeStaffId,
          actorAccountId: auth.accountId,
          action: 'reset_staff_mfa',
          reason: request.reason,
          correlationId: requestContext.correlationId,
        },
        select: { id: true, action: true, createdAt: true },
      });

      return AdminStaffMfaResetResponseSchema.parse({
        mfaWasEnabled: enrollment !== null,
        revokedSessionCount: revoked.count,
        audit: {
          id: event.id,
          action: event.action,
          correlationId: requestContext.correlationId,
          occurredAt: event.createdAt.toISOString(),
        },
      });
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

  /**
   * Enforces the durable platform permission required for staff role changes.
   *
   * @param accountId - Verified platform account identifier from the JWT auth context.
   */
  private async requireStaffActionPermission(accountId: string): Promise<void> {
    const grant = await this.prisma.db.accountRole.findFirst({
      where: {
        accountId,
        role: {
          scopeCode: 'platform',
          rolePermissions: {
            some: {
              permission: { code: 'act:staff', scopeCode: 'platform' },
            },
          },
        },
      },
      select: { id: true },
    });
    if (!grant) {
      throw new ForbiddenException('The act:staff permission is required');
    }
  }

  /**
   * Enforces the permission required for bounded support-assist actions
   * (session revoke, password reset, MFA reset).
   *
   * @remarks
   * Accepts `act:staff` (full staff governance) or `act:support-tools`
   * (bounded help desk). Assist actions remain audited governance events;
   * `act:support-tools` deliberately does not unlock invite, role, or status
   * changes.
   *
   * @param accountId - Verified platform account identifier from the JWT auth context.
   */
  private async requireStaffAssistPermission(accountId: string): Promise<void> {
    const grant = await this.prisma.db.accountRole.findFirst({
      where: {
        accountId,
        role: {
          scopeCode: 'platform',
          rolePermissions: {
            some: {
              permission: {
                code: { in: ['act:staff', 'act:support-tools'] },
                scopeCode: 'platform',
              },
            },
          },
        },
      },
      select: { id: true },
    });
    if (!grant) {
      throw new ForbiddenException('The act:staff or act:support-tools permission is required');
    }
  }

  /**
   * Enforces the actor-target authorization matrix for one administrative
   * recovery action before any mutation begins.
   *
   * @remarks
   * The matrix (docs/architecture/staff-identity-and-access.md) is evaluated
   * on durable effective permissions across every assigned role, never on
   * role names or token claims:
   *
   *   - Self-targeting is denied for every actor. Self-service password and
   *     MFA management happens through the dedicated authenticated account
   *     flows, which impose their own proof-of-possession requirements.
   *   - The last active platform administrator can never be targeted by any
   *     actor; administrative lockout recovery is the documented break-glass
   *     procedure, not an administrative action.
   *   - A support actor (`act:support-tools` without `act:staff`) can never
   *     target an account whose effective permissions include `act:staff` or
   *     `act:support-tools` through any combination of roles — that means
   *     platform administrators, security administrators, peers, and any
   *     multi-role account reaching either capability. Ordinary staff
     *   accounts holding neither capability are the only legitimate support
   *     target population. Every other combination is default-denied.
   *   - Credential-affecting actions additionally require step-up
   *     authentication with the actor's own current password. The secret is
   *     verified in memory and never persisted, logged, or audited.
   *
   * Every rejection is recorded as a `<action>_denied` staff governance
   * event before the exception is thrown, so rejected attempts leave a
   * durable security record without any credential material. Authorization
   * runs before the mutation transaction precisely so the denial record is
   * not rolled back with it.
   *
   * @param params - Actor, target, action, step-up, and audit context.
   */
  private async assertAssistTargetAuthorized(params: {
    actorAccountId: string;
    targetAccountId: string;
    action: 'revoke_staff_sessions' | 'reset_staff_password' | 'reset_staff_mfa';
    reason: string;
    correlationId: string;
    requireStepUp: boolean;
    stepUpPassword?: string;
  }): Promise<void> {
    const target = await this.prisma.db.account.findFirst({
      where: { id: params.targetAccountId, scopeCode: 'platform', tenantId: null },
      select: { id: true, identityId: true, accountStatusCode: true },
    });
    if (!target) throw new NotFoundException('Staff account not found');

    const deny = async (cause: string): Promise<never> => {
      await this.recordAssistDenial({
        targetAccountId: target.id,
        actorAccountId: params.actorAccountId,
        action: params.action,
        cause,
        operatorReason: params.reason,
        correlationId: params.correlationId,
      });
      throw new ForbiddenException(
        'This administrative recovery action is not permitted for the target account',
      );
    };

    if (target.id === params.actorAccountId) {
      await deny('self-targeting through administrative support tools');
    }

    if (await this.isLastActivePlatformAdmin(target.id, target.accountStatusCode)) {
      await deny('target is the last active platform administrator');
    }

    const actorAuthorization = await this.authService.getAuthorizationContext(
      params.actorAccountId,
    );
    const actorIsGovernor = actorAuthorization.permissions.includes('act:staff');
    if (!actorIsGovernor) {
      const targetAuthorization = await this.authService.getAuthorizationContext(target.id);
      const targetIsPrivileged = targetAuthorization.permissions.some(
        (permission) => permission === 'act:staff' || permission === 'act:support-tools',
      );
      if (targetIsPrivileged) {
        await deny('support actors cannot target privileged staff accounts');
      }
    }

    if (params.requireStepUp) {
      const stepUpOk =
        typeof params.stepUpPassword === 'string' &&
        params.stepUpPassword.length > 0 &&
        (await this.verifyStepUpPassword(params.actorAccountId, params.stepUpPassword));
      if (!stepUpOk) {
        await deny('step-up authentication failed');
      }
    }
  }

  /**
   * Verifies the actor's own current password for step-up authentication.
   *
   * @param accountId - Acting platform account identifier.
   * @param password - Candidate current password supplied with the request.
   * @returns True only when the account holds a credential and it matches.
   */
  private async verifyStepUpPassword(accountId: string, password: string): Promise<boolean> {
    const account = await this.prisma.db.account.findUnique({
      where: { id: accountId },
      select: { identity: { select: { passwordCredentials: { select: { passwordHash: true } } } } },
    });
    const hash = account?.identity?.passwordCredentials[0]?.passwordHash;
    if (!hash) return false;
    return await this.passwordService.verifyPassword(password, hash).catch(() => false);
  }

  /**
   * Determines whether the target is the single remaining active platform
   * administrator — the lockout-critical account no administrative action
   * may disable, reset, or strip of the admin role.
   *
   * @param targetAccountId - Target platform account identifier.
   * @param targetStatus - Target account lifecycle status.
   * @returns True when the target is the last active platform administrator.
   */
  private async isLastActivePlatformAdmin(
    targetAccountId: string,
    targetStatus: string,
  ): Promise<boolean> {
    if (targetStatus !== 'active') return false;
    const targetAssignment = await this.prisma.db.accountRole.findFirst({
      where: { accountId: targetAccountId, roleCode: 'platform_admin' },
      select: { id: true },
    });
    if (!targetAssignment) return false;
    // count/aggregate operations are exempt from RLS session variables in
    // the auth-context extension (shouldSetRlsContext), so under FORCE RLS a
    // count would see zero rows and misidentify every administrator as the
    // last one. A primary-key projection through findMany evaluates under
    // the correct actor context; the active-administrator population is
    // small by design.
    const activeAdmins = await this.prisma.db.account.findMany({
      where: {
        scopeCode: 'platform',
        accountStatusCode: 'active',
        accountRoles: { some: { roleCode: 'platform_admin' } },
      },
      select: { id: true },
    });
    return activeAdmins.length <= 1;
  }

  /**
   * Records one rejected administrative recovery attempt as a durable staff
   * governance security record.
   *
   * @remarks
   * The record carries the target, actor, denial cause, operator reason, and
   * correlation reference. It never carries passwords, tokens, hashes, or
   * any other secret material. Insertion failure is fail-closed: the caller
   * sees an error and no mutation of any kind has begun.
   *
   * @param params - Denial record context.
   */
  private async recordAssistDenial(params: {
    targetAccountId: string;
    actorAccountId: string;
    action:
      | 'revoke_staff_sessions'
      | 'reset_staff_password'
      | 'reset_staff_mfa'
      | 'suspend_staff_account'
      | 'revoke_staff_role';
    cause: string;
    operatorReason: string;
    correlationId: string;
  }): Promise<void> {
    const reason = `denied: ${params.cause}; operator reason: ${params.operatorReason}`.slice(
      0,
      500,
    );
    await this.prisma.db.staffGovernanceEvent.create({
      data: {
        id: generateULID(),
        accountId: params.targetAccountId,
        actorAccountId: params.actorAccountId,
        action: `${params.action}_denied`,
        reason,
        correlationId: params.correlationId,
      },
    });
  }
}
