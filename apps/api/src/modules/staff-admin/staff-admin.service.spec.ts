import { describe, expect, it, vi } from 'vitest';

import type { AuthService } from '../../auth/auth.service';
import type { PasswordService } from '../../infrastructure/password.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';
import type { PrismaService } from '../../prisma/prisma.service';
import { MailService } from '../../mail/mail.service';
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
  const transaction = vi
    .fn()
    .mockImplementation(async (operation: (tx: unknown) => Promise<unknown>) =>
      operation({
        account: { findMany, count },
        role: { findMany: findManyRoles },
        authEvent: { groupBy },
      }),
    );
  const db = {
    account: { findMany, count },
    role: { findMany: findManyRoles },
    authEvent: { groupBy },
    $transaction: transaction,
  };
  // The service reads rows/totals inside one RLS transaction; route the
  // boundary through the mocked client's own $transaction so transaction
  // count assertions hold and tx-shaped delegates serve the wrapped reads.
  vi.spyOn(AuthContextManager, 'withRlsTransaction').mockImplementation(
    async (client: unknown, operation: (tx: unknown) => Promise<unknown>) =>
      await (client as { $transaction: (op: unknown) => Promise<unknown> }).$transaction(
        async (tx: unknown) => {
          // Mirror the real boundary's context installation so specs can
          // keep asserting the RLS session-variable writes happen.
          const executeRaw = (tx as { $executeRaw?: () => Promise<unknown> }).$executeRaw;
          if (executeRaw) await executeRaw.call(tx);
          return await operation(tx);
        },
      ),
  );
  const service = new StaffAdminService(
    {
      db,
    } as unknown as PrismaService,
    { getAuthorizationContext } as unknown as AuthService,
    { hashPassword: vi.fn() } as unknown as PasswordService,
    {
      send: vi.fn().mockResolvedValue({ status: 'queued', eventId: 'evt' }),
    } as unknown as MailService,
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
          displayName: null,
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
      id: 'clsk3j2x90000a1b2c3d4e5f6',
      eventType: 'login_success',
      success: true,
      timestamp: new Date('2026-11-29T10:20:30.000Z'),
      failureReason: null,
      sessionId: '01M8P199F9M04ZEC0H4B3N9933',
      ipAddress: '203.0.113.10',
      userAgent: 'VitestBrowser/1.0',
    },
  ]);
  const countAuthEvents = vi.fn().mockResolvedValue(1);
  const getAuthorizationContext = vi.fn().mockResolvedValue({
    roles: ['platform_admin'],
    permissions: ['view:staff'],
  });
  const updateAccount = vi.fn().mockResolvedValue({
    id: '01M8JBT2VY64A0HG40AY1SN3NF',
    accountStatusCode: 'suspended',
  });
  const createAccount = vi.fn().mockResolvedValue({
    id: '01M8P192GT8Q9VYCGXPSRP0GDP',
    accountStatusCode: 'active',
    createdAt: new Date('2026-11-30T10:20:31.000Z'),
  });
  const updateManySessions = vi.fn().mockResolvedValue({ count: 2 });
  const findUniqueIdentity = vi.fn().mockResolvedValue(null);
  const createIdentity = vi.fn().mockResolvedValue({
    id: '01M8P192GPSHDJS8JVWCEZCVMZ',
    createdAt: new Date('2026-11-30T10:20:31.000Z'),
  });
  const createPasswordCredential = vi.fn().mockResolvedValue({});
  const createInvitationToken = vi.fn().mockResolvedValue({});
  const createManyAccountRoles = vi.fn().mockResolvedValue({ count: 1 });
  const hashPassword = vi.fn().mockResolvedValue({
    hash: '$argon2id$hashed-temporary-password',
    version: { algorithm: 'argon2id', version: 2, parameters: {} },
    createdAt: new Date('2026-11-30T10:20:31.000Z'),
  });
  const modelDelegates = {
    account: {
      findFirst: findFirstAccount,
      update: updateAccount,
      create: createAccount,
      // More than one active administrator: the lockout protection never
      // engages in these governance-path unit tests.
      count: vi.fn().mockResolvedValue(2),
      findMany: vi.fn().mockResolvedValue([{ id: 'admin-one' }, { id: 'admin-two' }]),
    },
    session: { updateMany: updateManySessions },
    identity: { findUnique: findUniqueIdentity, create: createIdentity },
    passwordCredential: { create: createPasswordCredential },
    staffInvitationToken: { create: createInvitationToken },
    accountRole: {
      findFirst: findFirstAccountRole,
      findUnique: findUniqueAccountRole,
      findMany: findManyAccountRoles,
      create: createAccountRole,
      createMany: createManyAccountRoles,
      delete: deleteAccountRole,
    },
    role: { findFirst: findFirstRole, findMany: findManyRoles },
    // Role assignments in these tests exercise assignment mechanics, not
    // privilege-escalation rules: the granted permissions stay within the
    // mocked actor envelope and carry no governance capability.
    rolePermission: {
      findMany: vi.fn().mockResolvedValue([{ permission: { code: 'view:staff' } }]),
    },
    staffGovernanceEvent: { create: createGovernanceEvent },
    authEvent: {
      groupBy: groupByAuthEvents,
      findMany: findManyAuthEvents,
      count: countAuthEvents,
    },
  };
  const executeRaw = vi.fn().mockResolvedValue(0);
  const transaction = vi
    .fn()
    .mockImplementation(async (operation: (tx: unknown) => Promise<unknown>) =>
      operation({ ...modelDelegates, $executeRaw: executeRaw }),
    );
  const sendMail = vi.fn().mockResolvedValue({ status: 'queued', eventId: 'evt' });
  const service = new StaffAdminService(
    { db: { ...modelDelegates, $transaction: transaction } } as unknown as PrismaService,
    { getAuthorizationContext } as unknown as AuthService,
    { hashPassword } as unknown as PasswordService,
    { send: sendMail } as unknown as MailService,
  );
  return {
    service,
    sendMail,
    findFirstAccount,
    findFirstRole,
    findFirstAccountRole,
    findUniqueAccountRole,
    findManyRoles,
    createAccountRole,
    createManyAccountRoles,
    deleteAccountRole,
    findManyAccountRoles,
    createGovernanceEvent,
    updateAccount,
    createAccount,
    updateManySessions,
    findUniqueIdentity,
    createIdentity,
    createPasswordCredential,
    createInvitationToken,
    hashPassword,
    findManyAuthEvents,
    countAuthEvents,
    groupByAuthEvents,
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

function inviteInPlatformContext(service: StaffAdminService, input: unknown) {
  const auth = {
    accountId: 'platform-account',
    identityId: 'platform-identity',
    scope: 'platform' as const,
  };
  return AuthContextManager.withContext(auth, async () =>
    service.inviteStaff(input, auth, {
      correlationId: 'corr-123456',
      actor: { kind: 'platform', scope: 'platform', userId: auth.accountId },
    }),
  );
}

function listAccessEventsInPlatformContext(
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
    service.listStaffAccessEvents(staffId, input, auth),
  );
}

describe('StaffAdminService detail and role governance', () => {
  it('returns staff detail with assignment metadata and bounded access history', async () => {
    const { service } = detailService();

    await expect(detailInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF')).resolves.toEqual({
      staff: {
        id: '01M8JBT2VY64A0HG40AY1SN3NF',
        email: 'platform.admin@spareparts.local',
        displayName: null,
        roles: [{ code: 'platform_admin', name: 'Platform administrator' }],
        status: 'active',
        createdAt: '2026-11-20T10:20:30.000Z',
        lastLoginAt: '2026-11-29T10:20:30.000Z',
      },
      profile: null,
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

  it('accepts act:staff or act:support-tools for session revocation', async () => {
    const { service, findFirstAccountRole, createGovernanceEvent } = detailService();
    createGovernanceEvent.mockResolvedValue({
      id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
      action: 'revoke_staff_sessions',
      createdAt: new Date('2026-11-30T10:20:31.000Z'),
    });

    await revokeSessionsInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF', {
      reason: 'Revoking sessions during access review',
    });

    expect(findFirstAccountRole).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          role: expect.objectContaining({
            rolePermissions: expect.objectContaining({
              some: expect.objectContaining({
                permission: expect.objectContaining({
                  code: { in: ['act:staff', 'act:support-tools'] },
                }),
              }),
            }),
          }),
        }),
      }),
    );
  });

  it('keeps staff role changes restricted to act:staff only', async () => {
    const { service, findFirstAccountRole } = detailService();
    findFirstAccountRole.mockResolvedValue(null);

    await expect(
      updateRoleInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF', {
        action: 'add',
        roleCode: 'platform_auditor',
        reason: 'Support grant must not unlock role changes',
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(findFirstAccountRole).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          role: expect.objectContaining({
            rolePermissions: expect.objectContaining({
              some: expect.objectContaining({
                permission: expect.objectContaining({ code: 'act:staff' }),
              }),
            }),
          }),
        }),
      }),
    );
  });

  it('invites a staff account atomically with credential, roles, and audit event', async () => {
    const {
      service,
      hashPassword,
      createIdentity,
      createPasswordCredential,
      createAccount,
      createManyAccountRoles,
      createGovernanceEvent,
      findManyRoles,
      createInvitationToken,
      sendMail,
    } = detailService();
    findManyRoles.mockResolvedValue([{ code: 'platform_auditor', name: 'Platform Auditor' }]);
    createGovernanceEvent.mockResolvedValue({
      id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
      action: 'invite_staff_account',
      createdAt: new Date('2026-11-30T10:20:31.000Z'),
    });

    const result = await inviteInPlatformContext(service, {
      email: 'Invited.Staff@Spareparts-Platform.TEST',
      roleCodes: ['platform_auditor'],
      reason: 'Quarterly access review requires a second auditor',
    });

    expect(result.staff).toMatchObject({
      email: 'invited.staff@spareparts-platform.test',
      status: 'active',
      lastLoginAt: null,
    });
    expect(result.inviteToken.length).toBeGreaterThanOrEqual(32);
    expect(result.inviteExpiresAt).toBeTruthy();
    expect(result.inviteEmailQueued).toBe(true);
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        template: 'staff_invite',
        message: expect.objectContaining({
          to: 'invited.staff@spareparts-platform.test',
          text: expect.stringContaining('/invite/accept?token='),
        }),
      }),
    );
    expect(result.audit).toMatchObject({
      action: 'invite_staff_account',
      correlationId: 'corr-123456',
    });
    // Invitation links replace issued credentials: no password is created and
    // only the token's SHA-256 hash is persisted.
    expect(hashPassword).not.toHaveBeenCalled();
    expect(createPasswordCredential).not.toHaveBeenCalled();
    expect(createInvitationToken).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
          createdByAccountId: 'platform-account',
        }),
      }),
    );
    expect(createAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ scopeCode: 'platform', tenantId: null }),
      }),
    );
    expect(createManyAccountRoles).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            roleCode: 'platform_auditor',
            assignedBy: 'platform-account',
          }),
        ],
      }),
    );
    expect(createGovernanceEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'invite_staff_account',
          correlationId: 'corr-123456',
        }),
      }),
    );
    expect(createIdentity).toHaveBeenCalled();
  });

  it('rejects invitations for non-platform role codes', async () => {
    const { service, createIdentity, createGovernanceEvent } = detailService();

    await expect(
      inviteInPlatformContext(service, {
        email: 'new.staff@spareparts-platform.test',
        roleCodes: ['tenant_owner'],
        reason: 'Role validation check for invite',
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(createIdentity).not.toHaveBeenCalled();
    expect(createGovernanceEvent).not.toHaveBeenCalled();
  });

  it('rejects invitations for a registered email without disclosing existence', async () => {
    const { service, findUniqueIdentity, createIdentity, createGovernanceEvent, findManyRoles } =
      detailService();
    findManyRoles.mockResolvedValue([{ code: 'platform_auditor', name: 'Platform Auditor' }]);
    findUniqueIdentity.mockResolvedValue({ id: 'existing-identity' });

    await expect(
      inviteInPlatformContext(service, {
        email: 'registered@spareparts-platform.test',
        roleCodes: ['platform_auditor'],
        reason: 'Duplicate invite check for existence safety',
      }),
    ).rejects.toMatchObject({
      status: 409,
      message:
        'This email is already registered. Check the staff directory or use a different address.',
    });
    expect(createIdentity).not.toHaveBeenCalled();
    expect(createGovernanceEvent).not.toHaveBeenCalled();
  });

  it('fails staff invitations closed without act:staff', async () => {
    const { service, findFirstAccountRole, transaction } = detailService();
    findFirstAccountRole.mockResolvedValue(null);

    await expect(
      inviteInPlatformContext(service, {
        email: 'new.staff@spareparts-platform.test',
        roleCodes: ['platform_auditor'],
        reason: 'Permission guard check for invite',
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('lists paginated staff access events with filter options', async () => {
    const { service, groupByAuthEvents } = detailService();
    groupByAuthEvents.mockResolvedValue([
      { eventType: 'login_success' },
      { eventType: 'login_failure' },
    ]);

    await expect(
      listAccessEventsInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF', {
        page: '1',
        page_size: '10',
      }),
    ).resolves.toMatchObject({
      events: [
        {
          id: 'clsk3j2x90000a1b2c3d4e5f6',
          eventType: 'login_success',
          success: true,
          sessionId: '01M8P199F9M04ZEC0H4B3N9933',
          ipAddress: '203.0.113.10',
        },
      ],
      pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
      filters: { eventTypes: ['login_failure', 'login_success'] },
    });
  });

  it('applies event type and outcome filters to the platform-scoped query', async () => {
    const { service, findManyAuthEvents } = detailService();

    await listAccessEventsInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF', {
      event_type: 'login_failure',
      outcome: 'failure',
      page: '2',
      page_size: '20',
    });

    expect(findManyAuthEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          accountId: '01M8JBT2VY64A0HG40AY1SN3NF',
          scope: 'platform',
          eventType: 'login_failure',
          success: false,
        }),
        skip: 20,
        take: 20,
      }),
    );
  });

  it('rejects access events for a missing staff account', async () => {
    const { service, findFirstAccount, findManyAuthEvents } = detailService();
    findFirstAccount.mockResolvedValue(null);

    await expect(
      listAccessEventsInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF', {}),
    ).rejects.toMatchObject({ status: 404 });
    expect(findManyAuthEvents).not.toHaveBeenCalled();
  });

  it('fails access events closed without view:staff', async () => {
    const { service, getAuthorizationContext, findManyAuthEvents } = detailService();
    getAuthorizationContext.mockResolvedValue({ roles: ['support_operator'], permissions: [] });

    await expect(
      listAccessEventsInPlatformContext(service, '01M8JBT2VY64A0HG40AY1SN3NF', {}),
    ).rejects.toMatchObject({ status: 403 });
    expect(findManyAuthEvents).not.toHaveBeenCalled();
  });
});
