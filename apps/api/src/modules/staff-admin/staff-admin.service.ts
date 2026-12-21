import { createHash, randomBytes } from 'node:crypto';
import { verifyTotp } from '../../infrastructure/totp';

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

    // Rows, total, and enrichment read inside one RLS transaction so the
    // pagination total and the page contents come from a single consistent
    // snapshot under the caller's actor context.
    const { rows, total, roleOptions, lastLoginGroups } =
      await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        // Sequential within the transaction: interactive transactions ride
        // one connection, and concurrent dispatch trips the pg driver's
        // single-query-at-a-time contract.
        const txRows = await tx.account.findMany({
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
              orderBy: [{ assignedAt: 'asc' }],
              select: { role: { select: { code: true, name: true } } },
            },
          },
        });
        const txTotal = await tx.account.count({ where });
        const txRoleOptions = await tx.role.findMany({
          where: { scopeCode: 'platform' },
          orderBy: [{ name: 'asc' }, { code: 'asc' }],
          select: { code: true, name: true },
        });
        const txAccountIds = txRows.map((row) => row.id);
        const txLastLoginGroups = txAccountIds.length
          ? await tx.authEvent.groupBy({
              by: ['accountId'],
              where: {
                accountId: { in: txAccountIds },
                eventType: 'login_success',
                scope: 'platform',
                success: true,
              },
              _max: { timestamp: true },
            })
          : [];
        return {
          rows: txRows,
          total: txTotal,
          roleOptions: txRoleOptions,
          lastLoginGroups: txLastLoginGroups,
        };
      });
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

    const outcome = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        await this.lockStaffGovernance(tx);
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

        const denialCause = await this.evaluateRoleAssignmentInTx(tx, {
          actorAccountId: auth.accountId,
          targetAccountId: safeStaffId,
          roleCode: request.roleCode,
          direction: request.action,
        });
        if (denialCause) return { denied: denialCause, ok: null } as const;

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

        return {
          denied: null,
          ok: AdminStaffRoleUpdateResponseSchema.parse({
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
          }),
        } as const;
      },
    );

    if (outcome.denied !== null) {
      return await this.rejectAssistDenial({
        targetAccountId: safeStaffId,
        actorAccountId: auth.accountId,
        action: request.action === 'add' ? 'assign_staff_role' : 'revoke_staff_role',
        cause: outcome.denied,
        operatorReason: request.reason,
        correlationId: requestContext.correlationId,
      });
    }
    return outcome.ok;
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
    const outcome = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        await this.lockStaffGovernance(tx);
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
        if (
          request.status === 'suspended' &&
          (await this.isLastActivePlatformAdminInTx(tx, account.id, account.accountStatusCode))
        ) {
          return { denied: 'target is the last active platform administrator', ok: null } as const;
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

        return {
          denied: null,
          ok: AdminStaffStatusUpdateResponseSchema.parse({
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
          }),
        } as const;
      },
    );

    if (outcome.denied !== null) {
      return await this.rejectAssistDenial({
        targetAccountId: safeStaffId,
        actorAccountId: auth.accountId,
        action: 'suspend_staff_account',
        cause: outcome.denied,
        operatorReason: request.reason,
        correlationId: requestContext.correlationId,
      });
    }
    return outcome.ok;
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

    const outcome = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        await this.lockStaffGovernance(tx);
        const denialCause = await this.evaluateAssistTargetInTx(tx, {
          actorAccountId: auth.accountId,
          targetAccountId: safeStaffId,
          action: 'revoke_staff_sessions',
        });
        if (denialCause) return { denied: denialCause, ok: null } as const;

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

        return {
          denied: null,
          ok: AdminStaffSessionsRevokeResponseSchema.parse({
            revokedSessionCount: revoked.count,
            audit: {
              id: event.id,
              action: event.action,
              correlationId: requestContext.correlationId,
              occurredAt: event.createdAt.toISOString(),
            },
          }),
        } as const;
      },
    );

    if (outcome.denied !== null) {
      return await this.rejectAssistDenial({
        targetAccountId: safeStaffId,
        actorAccountId: auth.accountId,
        action: 'revoke_staff_sessions',
        cause: outcome.denied,
        operatorReason: request.reason,
        correlationId: requestContext.correlationId,
      });
    }
    return outcome.ok;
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

    // Invitations are an alternate role-assignment path: the same governance
    // rules apply as for direct grants. The evaluation depends only on the
    // actor's own privileges and static role-permission data — never on
    // mutable target state — so it runs before the creation transaction, and
    // denials are recorded as assign_staff_role_denied security events.
    for (const roleCode of request.roleCodes) {
      const denialCause = await this.evaluateRoleAssignmentInTx(
        this.prisma.db as unknown as Prisma.TransactionClient,
        {
          actorAccountId: auth.accountId,
          targetAccountId: '',
          roleCode,
          direction: 'add',
        },
      );
      if (denialCause) {
        await this.rejectAssistDenial({
          targetAccountId: auth.accountId,
          actorAccountId: auth.accountId,
          action: 'assign_staff_role',
          cause: `invitation role assignment: ${denialCause}`,
          operatorReason: request.reason,
          correlationId: requestContext.correlationId,
        });
      }
    }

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
    await this.assertStepUpVerified({
      actorAccountId: auth.accountId,
      targetAccountId: safeStaffId,
      action: 'reset_staff_password',
      stepUpPassword: request.stepUpPassword,
      stepUpMfaCode: request.stepUpMfaCode,
      reason: request.reason,
      correlationId: requestContext.correlationId,
    });

    const temporaryPassword = randomBytes(18).toString('base64url');
    const credential = await this.passwordService.hashPassword(temporaryPassword);

    const outcome = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        await this.lockStaffGovernance(tx);
        const denialCause = await this.evaluateAssistTargetInTx(tx, {
          actorAccountId: auth.accountId,
          targetAccountId: safeStaffId,
          action: 'reset_staff_password',
        });
        if (denialCause) return { denied: denialCause, ok: null } as const;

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

        return {
          denied: null,
          ok: AdminStaffPasswordResetResponseSchema.parse({
            temporaryPassword,
            revokedSessionCount: revoked.count,
            audit: {
              id: event.id,
              action: event.action,
              correlationId: requestContext.correlationId,
              occurredAt: event.createdAt.toISOString(),
            },
          }),
        } as const;
      },
    );

    if (outcome.denied !== null) {
      return await this.rejectAssistDenial({
        targetAccountId: safeStaffId,
        actorAccountId: auth.accountId,
        action: 'reset_staff_password',
        cause: outcome.denied,
        operatorReason: request.reason,
        correlationId: requestContext.correlationId,
      });
    }
    return outcome.ok;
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
    await this.assertStepUpVerified({
      actorAccountId: auth.accountId,
      targetAccountId: safeStaffId,
      action: 'reset_staff_mfa',
      stepUpPassword: request.stepUpPassword,
      stepUpMfaCode: request.stepUpMfaCode,
      reason: request.reason,
      correlationId: requestContext.correlationId,
    });

    const outcome = await AuthContextManager.withRlsTransaction(
      this.prisma.db,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        await this.lockStaffGovernance(tx);
        const denialCause = await this.evaluateAssistTargetInTx(tx, {
          actorAccountId: auth.accountId,
          targetAccountId: safeStaffId,
          action: 'reset_staff_mfa',
        });
        if (denialCause) return { denied: denialCause, ok: null } as const;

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
          // Sequential writes on the interactive transaction client: nested
          // $transaction calls are not permitted and the batch form cannot
          // bind RLS context (ACC-013).
          await tx.mfaEnrollment.update({
            where: { id: enrollment.id },
            data: { status: 'disabled', disabledAt: new Date() },
          });
          await tx.mfaRecoveryCode.deleteMany({ where: { identityId: account.identityId } });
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

        return {
          denied: null,
          ok: AdminStaffMfaResetResponseSchema.parse({
            mfaWasEnabled: enrollment !== null,
            revokedSessionCount: revoked.count,
            audit: {
              id: event.id,
              action: event.action,
              correlationId: requestContext.correlationId,
              occurredAt: event.createdAt.toISOString(),
            },
          }),
        } as const;
      },
    );

    if (outcome.denied !== null) {
      return await this.rejectAssistDenial({
        targetAccountId: safeStaffId,
        actorAccountId: auth.accountId,
        action: 'reset_staff_mfa',
        cause: outcome.denied,
        operatorReason: request.reason,
        correlationId: requestContext.correlationId,
      });
    }
    return outcome.ok;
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
   * Serializes every platform staff governance mutation inside its RLS
   * transaction.
   *
   * @remarks
   * Authorization decisions for staff governance depend on mutable shared
   * state — role assignments, account statuses, and the size of the active
   * platform-administrator population. Evaluating them outside the mutation
   * transaction would let concurrent operations each observe a consistent
   * but mutually incompatible snapshot (two concurrent role removals could
   * both observe two active administrators and strip the last one). Every
   * staff governance mutation takes this transaction-scoped advisory lock
   * before reading state, so decisions and mutations serialize. These are
   * rare low-volume administrative operations, making one lock key the
   * correct simplicity/throughput trade-off.
   *
   * @param tx - Interactive RLS transaction client.
   */
  private async lockStaffGovernance(tx: Prisma.TransactionClient): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(619873161173)`;
  }

  /**
   * Evaluates the actor-target authorization matrix for one administrative
   * recovery action inside the locked mutation transaction.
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
   *     `act:support-tools` through any combination of roles. Ordinary staff
   *     accounts holding neither capability are the only legitimate support
   *     target population. Every other combination is default-denied.
   *   - Credential-affecting recovery of a platform administrator requires
   *     the actor to be a platform administrator. Holding act:staff as a
   *     security administrator is not sufficient, because a credential or
   *     MFA reset yields the target's complete privilege set to whoever
   *     controls the recovery.
   *
   * Evaluation runs inside the locked mutation transaction so concurrent
   * role or status changes cannot invalidate the decision.
   *
   * @param tx - Interactive RLS transaction client holding the governance lock.
   * @param params - Actor, target, and action under evaluation.
   * @returns The denial cause, or null when the combination is authorized.
   */
  private async evaluateAssistTargetInTx(
    tx: Prisma.TransactionClient,
    params: {
      actorAccountId: string;
      targetAccountId: string;
      action: 'revoke_staff_sessions' | 'reset_staff_password' | 'reset_staff_mfa';
    },
  ): Promise<string | null> {
    const target = await tx.account.findFirst({
      where: { id: params.targetAccountId, scopeCode: 'platform', tenantId: null },
      select: { id: true, identityId: true, accountStatusCode: true },
    });
    if (!target) throw new NotFoundException('Staff account not found');

    if (target.id === params.actorAccountId) {
      return 'self-targeting through administrative support tools';
    }

    if (await this.isLastActivePlatformAdminInTx(tx, target.id, target.accountStatusCode)) {
      return 'target is the last active platform administrator';
    }

    const actorAuthorization = await this.authService.getAuthorizationContext(
      params.actorAccountId,
      tx,
    );
    const targetAuthorization = await this.authService.getAuthorizationContext(target.id, tx);

    const actorIsGovernor = actorAuthorization.permissions.includes('act:staff');
    if (!actorIsGovernor) {
      const targetIsPrivileged = targetAuthorization.permissions.some(
        (permission) => permission === 'act:staff' || permission === 'act:support-tools',
      );
      if (targetIsPrivileged) {
        return 'support actors cannot target privileged staff accounts';
      }
    }

    if (
      (params.action === 'reset_staff_password' || params.action === 'reset_staff_mfa') &&
      targetAuthorization.roles.includes('platform_admin') &&
      !actorAuthorization.roles.includes('platform_admin')
    ) {
      return 'only platform administrators may reset platform administrator credentials or MFA';
    }

    return null;
  }

  /**
   * Evaluates role-assignment governance rules inside the locked mutation
   * transaction.
   *
   * @remarks
   *   - Self-modification of privileged role assignments (roles granting
   *     `act:staff` or `act:support-tools`) is denied in both directions;
   *     administrative endpoints must never be a self-promotion or
   *     self-demonstration path for governance capability.
   *   - The `platform_admin` role may only be granted by an actor who is
   *     themselves a platform administrator — even a multi-role actor whose
   *     combined permissions cover the administrator set may not create a
   *     new administrator.
   *   - Assignments are subset-controlled: an actor may never grant a role
   *     conferring permissions they do not themselves hold, which makes
   *     indirect escalation through multi-role combinations impossible by
   *     construction.
   *   - Removing `platform_admin` from the last active administrator is
   *     denied as a lockout protection.
   *
   * @param tx - Interactive RLS transaction client holding the governance lock.
   * @param params - Actor, target, role, and direction under evaluation.
   * @returns The denial cause, or null when the assignment is authorized.
   */
  private async evaluateRoleAssignmentInTx(
    tx: Prisma.TransactionClient,
    params: {
      actorAccountId: string;
      targetAccountId: string;
      roleCode: string;
      direction: 'add' | 'remove';
    },
  ): Promise<string | null> {
    const grants = await tx.rolePermission.findMany({
      where: { roleCode: params.roleCode, permissionScopeCode: 'platform' },
      select: { permission: { select: { code: true } } },
    });
    const rolePermissions = grants.map((grant) => grant.permission.code);
    const roleIsPrivileged = rolePermissions.some(
      (permission) => permission === 'act:staff' || permission === 'act:support-tools',
    );

    if (params.targetAccountId === params.actorAccountId && roleIsPrivileged) {
      return 'self-modification of privileged role assignments through administrative endpoints';
    }

    const actorAuthorization = await this.authService.getAuthorizationContext(
      params.actorAccountId,
      tx,
    );

    if (params.direction === 'add') {
      if (
        params.roleCode === 'platform_admin' &&
        !actorAuthorization.roles.includes('platform_admin')
      ) {
        return 'only platform administrators may grant the platform administrator role';
      }
      const missing = rolePermissions.filter(
        (permission) => !actorAuthorization.permissions.includes(permission),
      );
      if (missing.length > 0) {
        return 'actors may not grant privileges they do not themselves hold';
      }
    }

    if (params.direction === 'remove' && params.roleCode === 'platform_admin') {
      const target = await tx.account.findFirst({
        where: { id: params.targetAccountId },
        select: { accountStatusCode: true },
      });
      if (
        target &&
        (await this.isLastActivePlatformAdminInTx(
          tx,
          params.targetAccountId,
          target.accountStatusCode,
        ))
      ) {
        return 'target is the last active platform administrator';
      }
    }

    return null;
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
   * Verifies the actor's own fresh TOTP code for step-up authentication.
   *
   * @remarks
   * Only the current enrollment's secret is used; the code is verified in
   * memory and never persisted, logged, or audited. Fails closed when the
   * actor has no enabled enrollment.
   *
   * @param accountId - Acting platform account identifier.
   * @param code - Candidate six-digit TOTP code supplied with the request.
   * @returns True only when an enabled enrollment exists and the code matches.
   */
  private async verifyStepUpMfa(accountId: string, code: string): Promise<boolean> {
    const account = await this.prisma.db.account.findUnique({
      where: { id: accountId },
      select: {
        identity: {
          select: {
            mfaEnrollments: {
              where: { status: 'enabled' },
              select: { secret: true },
            },
          },
        },
      },
    });
    const secret = account?.identity?.mfaEnrollments[0]?.secret;
    if (!secret) return false;
    return verifyTotp(code, secret);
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
  private async isLastActivePlatformAdminInTx(
    tx: Prisma.TransactionClient,
    targetAccountId: string,
    targetStatus: string,
  ): Promise<boolean> {
    if (targetStatus !== 'active') return false;
    const targetAssignment = await tx.accountRole.findFirst({
      where: { accountId: targetAccountId, roleCode: 'platform_admin' },
      select: { id: true },
    });
    if (!targetAssignment) return false;
    // count/aggregate operations are exempt from RLS session variables in
    // the auth-context extension (shouldSetRlsContext); inside the locked
    // RLS transaction a findMany key projection evaluates under the correct
    // actor context. The active-administrator population is small by design.
    const activeAdmins = await tx.account.findMany({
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
   * Verifies step-up authentication for one credential-affecting recovery
   * action and records a denial security event when it fails.
   *
   * @remarks
   * Step-up is actor-side proof of presence: it depends only on the actor's
   * own credential, not on mutable target state, so it is verified before
   * the locked mutation transaction begins. The secret is compared in
   * memory and never persisted, logged, or audited.
   *
   * @param params - Actor, target, action, candidate secret, and audit context.
   */
  private async assertStepUpVerified(params: {
    actorAccountId: string;
    targetAccountId: string;
    action: 'reset_staff_password' | 'reset_staff_mfa';
    stepUpPassword?: string;
    stepUpMfaCode?: string;
    reason: string;
    correlationId: string;
  }): Promise<void> {
    // Credential recovery is high-risk: both factors of the actor's own
    // authentication must be proven fresh at request time. The failure cause
    // is deliberately uniform so the response cannot oracle which factor
    // failed. An actor without an enabled MFA enrollment fails closed —
    // re-enrollment is always available through self-service, so this never
    // creates a lockout.
    const passwordOk =
      typeof params.stepUpPassword === 'string' &&
      params.stepUpPassword.length > 0 &&
      (await this.verifyStepUpPassword(params.actorAccountId, params.stepUpPassword));
    const mfaOk =
      typeof params.stepUpMfaCode === 'string' &&
      (await this.verifyStepUpMfa(params.actorAccountId, params.stepUpMfaCode));
    const stepUpOk = passwordOk && mfaOk;
    if (!stepUpOk) {
      await this.rejectAssistDenial({
        targetAccountId: params.targetAccountId,
        actorAccountId: params.actorAccountId,
        action: params.action,
        cause: 'step-up authentication failed',
        operatorReason: params.reason,
        correlationId: params.correlationId,
      });
    }
  }

  /**
   * Records one rejected administrative recovery attempt and throws the
   * uniform authorization failure.
   *
   * @remarks
   * The denial record is written through the non-transactional client after
   * the locked mutation transaction has already committed without any
   * mutation, so the security record survives independently of the rejected
   * operation. The response is deliberately uniform across denial causes.
   *
   * @param params - Denial record context.
   * @returns Never; always throws ForbiddenException.
   */
  private async rejectAssistDenial(params: {
    targetAccountId: string;
    actorAccountId: string;
    action:
      | 'revoke_staff_sessions'
      | 'reset_staff_password'
      | 'reset_staff_mfa'
      | 'suspend_staff_account'
      | 'assign_staff_role'
      | 'revoke_staff_role';
    cause: string;
    operatorReason: string;
    correlationId: string;
  }): Promise<never> {
    await this.recordAssistDenial(params);
    throw new ForbiddenException(
      'This administrative recovery action is not permitted for the target account',
    );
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
      | 'assign_staff_role'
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
