import { describe, expect, it, vi } from 'vitest';

import type { AuthService } from '../../auth/auth.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';
import type { PrismaService } from '../../prisma/prisma.service';
import { StaffAdminService } from './staff-admin.service';

const platformAuth = {
  accountId: '01M8JBT2VY64A0HG40AY1SN3NF',
  identityId: '01M8JBT2VY64A0HG40AY1SN3NE',
  scope: 'platform' as const,
};

function serviceWith(rows: unknown[], total = rows.length) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const count = vi.fn().mockResolvedValue(total);
  const findManyRoles = vi.fn().mockResolvedValue([
    { code: 'platform_admin', name: 'Platform administrator' },
    { code: 'support_operator', name: 'Support operator' },
  ]);
  const groupBy = vi.fn().mockResolvedValue([
    {
      accountId: '01M8JBT2VY64A0HG40AY1SN3NF',
      _max: { timestamp: new Date('2026-11-29T10:20:30.000Z') },
    },
  ]);
  const getAuthorizationContext = vi.fn().mockResolvedValue({
    roles: ['platform_admin'],
    permissions: ['view:staff'],
  });
  const service = new StaffAdminService(
    {
      db: {
        account: { findMany, count },
        role: { findMany: findManyRoles },
        authEvent: { groupBy },
      },
    } as unknown as PrismaService,
    { getAuthorizationContext } as unknown as AuthService,
  );
  return { service, findMany, count, findManyRoles, groupBy, getAuthorizationContext };
}

describe('StaffAdminService', () => {
  it('lists validated staff rows with roles and last successful platform login', async () => {
    const { service, groupBy } = serviceWith([
      {
        id: '01M8JBT2VY64A0HG40AY1SN3NF',
        accountStatusCode: 'active',
        createdAt: new Date('2026-11-20T10:20:30.000Z'),
        identity: { email: 'platform.admin@spareparts.local' },
        accountRoles: [
          { role: { code: 'platform_admin', name: 'Platform administrator' } },
          { role: { code: 'support_operator', name: 'Support operator' } },
        ],
      },
    ]);

    await expect(service.listStaff({ page: '1', page_size: '10' }, platformAuth)).resolves.toEqual({
      staff: [
        {
          id: '01M8JBT2VY64A0HG40AY1SN3NF',
          email: 'platform.admin@spareparts.local',
          roles: [
            { code: 'platform_admin', name: 'Platform administrator' },
            { code: 'support_operator', name: 'Support operator' },
          ],
          status: 'active',
          createdAt: '2026-11-20T10:20:30.000Z',
          lastLoginAt: '2026-11-29T10:20:30.000Z',
        },
      ],
      pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
      filters: {
        roles: [
          { code: 'platform_admin', name: 'Platform administrator' },
          { code: 'support_operator', name: 'Support operator' },
        ],
        statuses: ['active', 'suspended', 'closed'],
      },
    });
    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          eventType: 'login_success',
          scope: 'platform',
          success: true,
        }),
      }),
    );
  });

  it('composes text, role, and status filters on platform-scoped accounts only', async () => {
    const { service, findMany, count } = serviceWith([]);

    await service.listStaff(
      { q: 'platform.admin', role: 'platform_admin', status: 'suspended' },
      platformAuth,
    );

    const expectedWhere = {
      scopeCode: 'platform',
      tenantId: null,
      OR: [
        { id: { contains: 'platform.admin', mode: 'insensitive' } },
        { identity: { email: { contains: 'platform.admin', mode: 'insensitive' } } },
      ],
      accountStatusCode: 'suspended',
      accountRoles: {
        some: {
          roleCode: 'platform_admin',
          role: { scopeCode: 'platform' },
        },
      },
    };
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expectedWhere }));
    expect(count).toHaveBeenCalledWith({ where: expectedWhere });
  });

  it('fails closed when the verified account lacks view:staff', async () => {
    const { service, findMany, getAuthorizationContext } = serviceWith([]);
    getAuthorizationContext.mockResolvedValue({ roles: ['support_operator'], permissions: [] });

    await expect(service.listStaff({}, platformAuth)).rejects.toMatchObject({
      status: 403,
      message: 'The view:staff permission is required',
    });
    expect(findMany).not.toHaveBeenCalled();
  });
});

function detailService() {
  const findFirstAccount = vi.fn().mockResolvedValue({
    id: '01M8JBT2VY64A0HG40AY1SN3NF',
    accountStatusCode: 'active',
    createdAt: new Date('2026-11-20T10:20:30.000Z'),
    identity: { email: 'platform.admin@spareparts.local' },
    accountRoles: [
      {
        assignedAt: new Date('2026-11-21T10:20:30.000Z'),
        assignedBy: '01M8JBT2VY64A0HG40AY1SN3NF',
        reason: 'Local development integration seed',
        role: { code: 'platform_admin', name: 'Platform administrator' },
      },
    ],
  });
  const findManyRoles = vi.fn().mockResolvedValue([
    { code: 'platform_admin', name: 'Platform administrator' },
    { code: 'platform_auditor', name: 'Platform Auditor' },
  ]);
  const findFirstRole = vi.fn().mockResolvedValue({ code: 'platform_auditor' });
  const findFirstAccountRole = vi.fn().mockResolvedValue({ id: 'grant_1' });
  const findUniqueAccountRole = vi.fn().mockResolvedValue(null);
  const createAccountRole = vi.fn().mockResolvedValue({ id: 'assignment_1' });
  const deleteAccountRole = vi.fn().mockResolvedValue({ id: 'assignment_1' });
  const findManyAccountRoles = vi.fn().mockResolvedValue([
    {
      assignedAt: new Date('2026-11-21T10:20:30.000Z'),
      assignedBy: '01M8JBT2VY64A0HG40AY1SN3NF',
      reason: 'Local development integration seed',
      role: { code: 'platform_admin', name: 'Platform administrator' },
    },
  ]);
  const createGovernanceEvent = vi.fn().mockResolvedValue({
    id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
    action: 'assign_staff_role',
    createdAt: new Date('2026-11-29T10:20:31.000Z'),
  });
  const groupByAuthEvents = vi.fn().mockResolvedValue([
    {
      accountId: '01M8JBT2VY64A0HG40AY1SN3NF',
      _max: { timestamp: new Date('2026-11-29T10:20:30.000Z') },
    },
  ]);
  const findManyAuthEvents = vi.fn().mockResolvedValue([
    {
      eventType: 'login_success',
      success: true,
      timestamp: new Date('2026-11-29T10:20:30.000Z'),
      failureReason: null,
    },
  ]);
  const getAuthorizationContext = vi.fn().mockResolvedValue({
    roles: ['platform_admin'],
    permissions: ['view:staff'],
  });
  const updateAccount = vi.fn().mockResolvedValue({
    id: '01M8JBT2VY64A0HG40AY1SN3NF',
    accountStatusCode: 'suspended',
  });
  const updateManySessions = vi.fn().mockResolvedValue({ count: 2 });
  const modelDelegates = {
    account: { findFirst: findFirstAccount, update: updateAccount },
    session: { updateMany: updateManySessions },
    accountRole: {
      findFirst: findFirstAccountRole,
      findUnique: findUniqueAccountRole,
      findMany: findManyAccountRoles,
      create: createAccountRole,
      delete: deleteAccountRole,
    },
    role: { findFirst: findFirstRole, findMany: findManyRoles },
    staffGovernanceEvent: { create: createGovernanceEvent },
    authEvent: { groupBy: groupByAuthEvents, findMany: findManyAuthEvents },
  };
  const executeRaw = vi.fn().mockResolvedValue(0);
  const transaction = vi
    .fn()
    .mockImplementation(async (operation: (tx: unknown) => Promise<unknown>) =>
      operation({ ...modelDelegates, $executeRaw: executeRaw }),
    );
  const service = new StaffAdminService(
    { db: { ...modelDelegates, $transaction: transaction } } as unknown as PrismaService,
    { getAuthorizationContext } as unknown as AuthService,
  );
  return {
    service,
    findFirstAccount,
    findFirstRole,
    findFirstAccountRole,
    findUniqueAccountRole,
    createAccountRole,
    deleteAccountRole,
    findManyAccountRoles,
    createGovernanceEvent,
    updateAccount,
    updateManySessions,
    getAuthorizationContext,
    transaction,
    executeRaw,
  };
}

function detailInPlatformContext(service: StaffAdminService, staffId: string) {
  return service.getStaffDetail(staffId, platformAuth);
}

function updateRoleInPlatformContext(service: StaffAdminService, staffId: string, input: unknown) {
  const auth = {
    accountId: 'platform-account',
    identityId: 'platform-identity',
    scope: 'platform' as const,
  };
  return AuthContextManager.withContext(auth, async () =>
    service.updateStaffRole(staffId, input, auth, {
      correlationId: 'corr-123456',
      actor: { kind: 'platform', scope: 'platform', userId: auth.accountId },
    }),
  );
}

function updateStatusInPlatformContext(
  service: StaffAdminService,
  staffId: string,
  input: unknown,
) {
  const auth = {
    accountId: 'platform-account',
    identityId: 'platform-identity',
    scope: 'platform' as const,
  };
  return AuthContextManager.withContext(auth, async () =>
    service.updateStaffStatus(staffId, input, auth, {
      correlationId: 'corr-123456',
      actor: { kind: 'platform', scope: 'platform', userId: auth.accountId },
    }),
  );
}

function revokeSessionsInPlatformContext(
  service: StaffAdminService,
  staffId: string,
  input: unknown,
) {
  const auth = {
    accountId: 'platform-account',
    identityId: 'platform-identity',
    scope: 'platform' as const,
  };
  return AuthContextManager.withContext(auth, async () =>
    service.revokeStaffSessions(staffId, input, auth, {
      correlationId: 'corr-123456',
      actor: { kind: 'platform', scope: 'platform', userId: auth.accountId },
    }),
  );
}

describe('StaffAdminService detail and role governance', () => {
  it('returns staff detail with assignment metadata and bounded access history', async () => {
    const { service } = detailService();

    await expect(detailInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF')).resolves.toEqual({
      staff: {
        id: '01M8JBT2VY64A0HG40AY1SN3NF',
        email: 'platform.admin@spareparts.local',
        roles: [{ code: 'platform_admin', name: 'Platform administrator' }],
        status: 'active',
        createdAt: '2026-11-20T10:20:30.000Z',
        lastLoginAt: '2026-11-29T10:20:30.000Z',
      },
      roles: [
        {
          role: { code: 'platform_admin', name: 'Platform administrator' },
          assignedAt: '2026-11-21T10:20:30.000Z',
          assignedBy: '01M8JBT2VY64A0HG40AY1SN3NF',
          reason: 'Local development integration seed',
        },
      ],
      availableRoles: [{ code: 'platform_auditor', name: 'Platform Auditor' }],
      accessEvents: [
        {
          eventType: 'login_success',
          success: true,
          occurredAt: '2026-11-29T10:20:30.000Z',
          failureReason: null,
        },
      ],
    });
  });

  it('rejects a missing staff account before reading posture data', async () => {
    const { service, findFirstAccount } = detailService();
    findFirstAccount.mockResolvedValue(null);

    await expect(
      detailInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF'),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('assigns a platform role atomically with an audit event', async () => {
    const { service, createAccountRole, createGovernanceEvent } = detailService();

    await expect(
      updateRoleInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF', {
        action: 'add',
        roleCode: 'platform_auditor',
        reason: 'Temporary audit access granted',
      }),
    ).resolves.toMatchObject({
      audit: {
        id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
        action: 'assign_staff_role',
        roleCode: 'platform_auditor',
        correlationId: 'corr-123456',
      },
    });
    expect(createAccountRole).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          accountId: '01M8JBT2VY64A0HG40AY1SN3NF',
          roleCode: 'platform_auditor',
          assignedBy: 'platform-account',
        }),
      }),
    );
    expect(createGovernanceEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          accountId: '01M8JBT2VY64A0HG40AY1SN3NF',
          actorAccountId: 'platform-account',
          action: 'assign_staff_role',
          roleCode: 'platform_auditor',
          correlationId: 'corr-123456',
        }),
      }),
    );
  });

  it('removes a platform role atomically with an audit event', async () => {
    const { service, findUniqueAccountRole, deleteAccountRole, createGovernanceEvent } =
      detailService();
    findUniqueAccountRole.mockResolvedValue({ id: 'assignment_1' });
    createGovernanceEvent.mockResolvedValue({
      id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
      action: 'revoke_staff_role',
      createdAt: new Date('2026-11-29T10:20:31.000Z'),
    });

    await expect(
      updateRoleInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF', {
        action: 'remove',
        roleCode: 'platform_auditor',
        reason: 'Temporary audit access ended',
      }),
    ).resolves.toMatchObject({
      audit: { action: 'revoke_staff_role', correlationId: 'corr-123456' },
    });
    expect(deleteAccountRole).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          accountId_roleCode: {
            accountId: '01M8JBT2VY64A0HG40AY1SN3NF',
            roleCode: 'platform_auditor',
          },
        },
      }),
    );
  });

  it('rejects redundant role transitions without writing audit state', async () => {
    const {
      service,
      findUniqueAccountRole,
      createAccountRole,
      deleteAccountRole,
      createGovernanceEvent,
    } = detailService();
    findUniqueAccountRole.mockResolvedValue({ id: 'assignment_1' });

    await expect(
      updateRoleInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF', {
        action: 'add',
        roleCode: 'platform_auditor',
        reason: 'Duplicate assignment attempt',
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(createAccountRole).not.toHaveBeenCalled();
    expect(deleteAccountRole).not.toHaveBeenCalled();
    expect(createGovernanceEvent).not.toHaveBeenCalled();
  });

  it('fails staff role changes closed without act:staff', async () => {
    const { service, findFirstAccountRole, transaction } = detailService();
    findFirstAccountRole.mockResolvedValue(null);

    await expect(
      updateRoleInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF', {
        action: 'add',
        roleCode: 'platform_auditor',
        reason: 'Temporary audit access granted',
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('suspends a staff account atomically with an audit event', async () => {
    const { service, updateAccount, createGovernanceEvent } = detailService();
    createGovernanceEvent.mockResolvedValue({
      id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
      action: 'suspend_staff_account',
      createdAt: new Date('2026-11-30T10:20:31.000Z'),
    });

    await expect(
      updateStatusInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF', {
        status: 'suspended',
        reason: 'Access review for governance verification',
      }),
    ).resolves.toMatchObject({
      staff: { id: '01M8JBT2VY64A0HG40AY1SN3NF', status: 'suspended' },
      audit: { action: 'suspend_staff_account', correlationId: 'corr-123456' },
    });
    expect(updateAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: '01M8JBT2VY64A0HG40AY1SN3NF' },
        data: { accountStatusCode: 'suspended' },
      }),
    );
    expect(createGovernanceEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          accountId: '01M8JBT2VY64A0HG40AY1SN3NF',
          actorAccountId: 'platform-account',
          action: 'suspend_staff_account',
          correlationId: 'corr-123456',
        }),
      }),
    );
  });

  it('reactivates a suspended staff account atomically with an audit event', async () => {
    const { service, findFirstAccount, updateAccount, createGovernanceEvent } = detailService();
    findFirstAccount.mockResolvedValue({
      id: '01M8JBT2VY64A0HG40AY1SN3NF',
      accountStatusCode: 'suspended',
      createdAt: new Date('2026-11-20T10:20:30.000Z'),
      identity: { email: 'platform.admin@spareparts.local' },
    });
    updateAccount.mockResolvedValue({
      id: '01M8JBT2VY64A0HG40AY1SN3NF',
      accountStatusCode: 'active',
    });
    createGovernanceEvent.mockResolvedValue({
      id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
      action: 'reactivate_staff_account',
      createdAt: new Date('2026-11-30T10:20:31.000Z'),
    });

    await expect(
      updateStatusInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF', {
        status: 'active',
        reason: 'Reinstating staff after review completion',
      }),
    ).resolves.toMatchObject({
      staff: { status: 'active' },
      audit: { action: 'reactivate_staff_account' },
    });
  });

  it('rejects redundant status transitions without writing audit state', async () => {
    const { service, findFirstAccount, updateAccount, createGovernanceEvent } = detailService();
    findFirstAccount.mockResolvedValue({
      id: '01M8JBT2VY64A0HG40AY1SN3NF',
      accountStatusCode: 'suspended',
      createdAt: new Date('2026-11-20T10:20:30.000Z'),
      identity: { email: 'platform.admin@spareparts.local' },
    });

    await expect(
      updateStatusInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF', {
        status: 'suspended',
        reason: 'Duplicate suspension attempt recorded',
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(updateAccount).not.toHaveBeenCalled();
    expect(createGovernanceEvent).not.toHaveBeenCalled();
  });

  it('blocks self-suspension before touching the transaction', async () => {
    const { service, transaction } = detailService();
    const auth = {
      accountId: '01M8JBT2VY64A0HG40AY1SN3NF',
      identityId: 'platform-identity',
      scope: 'platform' as const,
    };

    await expect(
      AuthContextManager.withContext(auth, async () =>
        service.updateStaffStatus(
          '01M8JBT2VY64A0HG40AY1SN3NF',
          { status: 'suspended', reason: 'Attempting self suspension guard check' },
          auth,
          {
            correlationId: 'corr-123456',
            actor: { kind: 'platform', scope: 'platform', userId: auth.accountId },
          },
        ),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('revokes active platform sessions atomically with an audit event', async () => {
    const { service, updateManySessions, createGovernanceEvent } = detailService();
    createGovernanceEvent.mockResolvedValue({
      id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
      action: 'revoke_staff_sessions',
      createdAt: new Date('2026-11-30T10:20:31.000Z'),
    });

    await expect(
      revokeSessionsInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF', {
        reason: 'Revoking sessions during access review',
      }),
    ).resolves.toMatchObject({
      revokedSessionCount: 2,
      audit: { action: 'revoke_staff_sessions', correlationId: 'corr-123456' },
    });
    expect(updateManySessions).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          accountId: '01M8JBT2VY64A0HG40AY1SN3NF',
          scopeCode: 'platform',
          revokedAt: null,
        }),
        data: expect.objectContaining({ revokedReasonCode: 'platform_governance' }),
      }),
    );
    expect(createGovernanceEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          accountId: '01M8JBT2VY64A0HG40AY1SN3NF',
          actorAccountId: 'platform-account',
          action: 'revoke_staff_sessions',
          correlationId: 'corr-123456',
        }),
      }),
    );
  });

  it('rejects session revocation for a missing staff account', async () => {
    const { service, findFirstAccount, updateManySessions, createGovernanceEvent } =
      detailService();
    findFirstAccount.mockResolvedValue(null);

    await expect(
      revokeSessionsInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF', {
        reason: 'Revoking sessions during access review',
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(updateManySessions).not.toHaveBeenCalled();
    expect(createGovernanceEvent).not.toHaveBeenCalled();
  });

  it('fails session revocation closed without act:staff', async () => {
    const { service, findFirstAccountRole, transaction } = detailService();
    findFirstAccountRole.mockResolvedValue(null);

    await expect(
      revokeSessionsInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF', {
        reason: 'Revoking sessions during access review',
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(transaction).not.toHaveBeenCalled();
  });
});
