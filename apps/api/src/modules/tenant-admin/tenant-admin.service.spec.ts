import { afterEach, describe, expect, it, vi } from 'vitest';

import { TenantAdminService } from './tenant-admin.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';

function serviceWith(rows: unknown[], total = rows.length) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const count = vi.fn().mockResolvedValue(total);
  const findUnique = vi.fn().mockResolvedValue(null);
  const findGovernanceFlag = vi.fn().mockResolvedValue(null);
  const findManyGovernanceFlags = vi.fn().mockResolvedValue([]);
  const createGovernanceFlag = vi.fn();
  const deleteGovernanceFlag = vi.fn();
  const updateTenant = vi.fn();
  const tenantGroupBy = vi.fn().mockResolvedValue([]);
  const createGovernanceEvent = vi.fn();
  const findManyGovernanceEvents = vi.fn().mockResolvedValue([]);
  const findAccountRole = vi.fn().mockResolvedValue({ id: 'account-role' });
  const productCount = vi.fn().mockResolvedValue(0);
  const orderCount = vi.fn().mockResolvedValue(0);
  const paymentCount = vi.fn().mockResolvedValue(0);
  const membershipCount = vi.fn().mockResolvedValue(0);
  const searchConfigurationCount = vi.fn().mockResolvedValue(0);
  const findManyAccountRoles = vi.fn().mockResolvedValue([]);
  const modelDelegates = {
    tenant: { findMany, count, findUnique, update: updateTenant, groupBy: tenantGroupBy },
    tenantGovernanceEvent: {
      create: createGovernanceEvent,
      findMany: findManyGovernanceEvents,
    },
    tenantGovernanceFlag: {
      findUnique: findGovernanceFlag,
      findMany: findManyGovernanceFlags,
      create: createGovernanceFlag,
      delete: deleteGovernanceFlag,
    },
    accountRole: { findFirst: findAccountRole, findMany: findManyAccountRoles },
    product: { count: productCount },
    order: { count: orderCount },
    payment: { count: paymentCount },
    tenantMembership: { count: membershipCount },
    searchRelevanceConfig: { count: searchConfigurationCount },
  };
  const executeRaw = vi.fn().mockResolvedValue(0);
  const queryRaw = vi.fn().mockResolvedValue([]);
  const transaction = vi
    .fn()
    .mockImplementation(async (operation: (tx: unknown) => Promise<unknown>) =>
      operation({ ...modelDelegates, $executeRaw: executeRaw }),
    );
  const mailService = { send: vi.fn().mockResolvedValue({ status: 'queued', eventId: 'evt-1' }) };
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
  const service = new TenantAdminService(
    {
      db: { ...modelDelegates, $transaction: transaction, $queryRaw: queryRaw },
    } as unknown as PrismaService,
    mailService as never,
  );
  return {
    service,
    mailService,
    findManyAccountRoles,
    findMany,
    count,
    findUnique,
    productCount,
    orderCount,
    paymentCount,
    membershipCount,
    searchConfigurationCount,
    updateTenant,
    createGovernanceEvent,
    findManyGovernanceEvents,
    findGovernanceFlag,
    findManyGovernanceFlags,
    createGovernanceFlag,
    deleteGovernanceFlag,
    findAccountRole,
    transaction,
    executeRaw,
    queryRaw,
    tenantGroupBy,
  };
}

function detailInPlatformContext(service: TenantAdminService, tenantId: string) {
  return AuthContextManager.withContext(
    {
      accountId: 'platform-account',
      identityId: 'platform-identity',
      scope: 'platform',
    },
    async () => await service.getTenantDetail(tenantId),
  );
}

function updateStatusInPlatformContext(
  service: TenantAdminService,
  tenantId: string,
  input: unknown,
) {
  const auth = {
    accountId: 'platform-account',
    identityId: 'platform-identity',
    scope: 'platform' as const,
  };
  return AuthContextManager.withContext(auth, async () =>
    service.updateTenantStatus(tenantId, input, auth, {
      correlationId: 'corr-123456',
      actor: { kind: 'platform', scope: 'platform', userId: auth.accountId },
    }),
  );
}

function updateFlagInPlatformContext(
  service: TenantAdminService,
  tenantId: string,
  input: unknown,
) {
  const auth = {
    accountId: 'platform-account',
    identityId: 'platform-identity',
    scope: 'platform' as const,
  };
  return AuthContextManager.withContext(auth, async () =>
    service.updateTenantGovernanceFlag(tenantId, input, auth, {
      correlationId: 'corr-123456',
      actor: { kind: 'platform', scope: 'platform', userId: auth.accountId },
    }),
  );
}

function updateVerificationInPlatformContext(
  service: TenantAdminService,
  tenantId: string,
  input: unknown,
) {
  const auth = {
    accountId: 'platform-account',
    identityId: 'platform-identity',
    scope: 'platform' as const,
  };
  return AuthContextManager.withContext(auth, async () =>
    service.updateTenantVerification(tenantId, input, auth, {
      correlationId: 'corr-123456',
      actor: { kind: 'platform', scope: 'platform', userId: auth.accountId },
    }),
  );
}

describe('TenantAdminService', () => {
  it('lists validated tenants with stable ordering and bounded pagination', async () => {
    const createdAt = new Date('2026-11-20T10:20:30.000Z');
    const { service, findMany, count } = serviceWith([
      { id: 'tenant_1', name: 'Acme Parts', status: 'active', createdAt },
    ]);

    await expect(service.listTenants({ page: '2', page_size: '20' })).resolves.toEqual({
      tenants: [
        {
          id: 'tenant_1',
          name: 'Acme Parts',
          status: 'active',
          createdAt: '2026-11-20T10:20:30.000Z',
        },
      ],
      pagination: { page: 2, pageSize: 20, total: 1, totalPages: 1 },
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 20,
        take: 20,
      }),
    );
    expect(count).toHaveBeenCalledWith({ where: {} });
  });

  it('composes text, status, and inclusive created-date filters', async () => {
    const { service, findMany } = serviceWith([]);

    await service.listTenants({
      q: 'brake',
      status: 'suspended',
      created_from: '2026-11-01',
      created_to: '2026-11-28',
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { name: { contains: 'brake', mode: 'insensitive' } },
            { id: { contains: 'brake', mode: 'insensitive' } },
          ],
          status: 'suspended',
          createdAt: {
            gte: new Date('2026-11-01T00:00:00.000Z'),
            lt: new Date('2026-11-29T00:00:00.000Z'),
          },
        },
      }),
    );
  });

  it('returns redacted tenant detail with aggregate-only counts', async () => {
    const {
      service,
      findUnique,
      productCount,
      orderCount,
      paymentCount,
      membershipCount,
      searchConfigurationCount,
      findManyGovernanceFlags,
      findManyGovernanceEvents,
    } = serviceWith([]);
    findUnique.mockResolvedValue({
      id: 'tenant_1',
      name: 'Acme Parts',
      status: 'suspended',
      createdAt: new Date('2026-11-20T10:20:30.000Z'),
      updatedAt: new Date('2026-11-21T10:20:30.000Z'),
      legalName: 'Acme Parts Trading PLC',
      businessForm: 'private_limited_company',
      tinNumber: '0012345678',
      commercialRegistrationNumber: 'CR-AA-2015-04812',
      businessLicenseNumber: 'BL-AA-2026-11843',
      licenseRenewedUntil: new Date('2026-07-07T00:00:00.000Z'),
      verificationStatus: 'verified',
    });
    productCount.mockResolvedValueOnce(8).mockResolvedValueOnce(5);
    orderCount.mockResolvedValue(20);
    paymentCount.mockResolvedValue(18);
    membershipCount.mockResolvedValue(3);
    searchConfigurationCount.mockResolvedValue(2);
    findManyGovernanceFlags.mockResolvedValue([
      {
        flag: 'risk_watch',
        note: 'Manual review required before escalation',
        createdAt: new Date('2026-11-21T10:20:30.000Z'),
      },
    ]);
    findManyGovernanceEvents.mockResolvedValue([
      {
        id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
        action: 'add_tenant_flag',
        flag: 'risk_watch',
        reason: 'Manual review required before escalation',
        correlationId: 'corr-123456',
        createdAt: new Date('2026-11-21T10:20:31.000Z'),
      },
    ]);

    await expect(detailInPlatformContext(service, 'tenant_1')).resolves.toEqual({
      tenant: {
        id: 'tenant_1',
        name: 'Acme Parts',
        status: 'suspended',
        createdAt: '2026-11-20T10:20:30.000Z',
        updatedAt: '2026-11-21T10:20:30.000Z',
      },
      governance: {
        flags: [
          {
            code: 'risk_watch',
            note: 'Manual review required before escalation',
            createdAt: '2026-11-21T10:20:30.000Z',
          },
        ],
        recentEvents: [
          {
            id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
            action: 'add_tenant_flag',
            flag: 'risk_watch',
            reason: 'Manual review required before escalation',
            correlationId: 'corr-123456',
            occurredAt: '2026-11-21T10:20:31.000Z',
          },
        ],
      },
      compliance: {
        legalName: 'Acme Parts Trading PLC',
        businessForm: 'private_limited_company',
        tinNumber: '0012345678',
        commercialRegistrationNumber: 'CR-AA-2015-04812',
        businessLicenseNumber: 'BL-AA-2026-11843',
        licenseRenewedUntil: '2026-07-07',
        verificationStatus: 'verified',
      },
      stats: {
        products: 8,
        publishedProducts: 5,
        orders: 20,
        payments: 18,
        memberships: 3,
        searchConfigurations: 2,
      },
    });
    expect(searchConfigurationCount).toHaveBeenCalledWith({
      where: { tenantId: 'tenant_1', status: 'active' },
    });
  });

  it('executes aggregate count groups inside RLS-scoped transactions', async () => {
    const { service, findUnique, transaction, executeRaw } = serviceWith([]);
    findUnique.mockResolvedValue({
      id: 'tenant_1',
      name: 'Acme Parts',
      status: 'active',
      createdAt: new Date('2026-11-20T10:20:30.000Z'),
      updatedAt: new Date('2026-11-21T10:20:30.000Z'),
      legalName: null,
      businessForm: null,
      tinNumber: null,
      commercialRegistrationNumber: null,
      businessLicenseNumber: null,
      licenseRenewedUntil: null,
      verificationStatus: 'unverified',
    });

    await detailInPlatformContext(service, 'tenant_1');

    expect(transaction).toHaveBeenCalledTimes(5);
    expect(executeRaw).toHaveBeenCalled();
  });

  it('marks individual aggregate counts unavailable without replacing them with zero', async () => {
    const { service, findUnique, productCount, orderCount } = serviceWith([]);
    findUnique.mockResolvedValue({
      id: 'tenant_1',
      name: 'Acme Parts',
      status: 'active',
      createdAt: new Date('2026-11-20T10:20:30.000Z'),
      updatedAt: new Date('2026-11-21T10:20:30.000Z'),
      legalName: null,
      businessForm: null,
      tinNumber: null,
      commercialRegistrationNumber: null,
      businessLicenseNumber: null,
      licenseRenewedUntil: null,
      verificationStatus: 'unverified',
    });
    productCount.mockResolvedValueOnce(0).mockResolvedValueOnce(0);
    orderCount.mockRejectedValue(new Error('orders projection unavailable'));

    await expect(detailInPlatformContext(service, 'tenant_1')).resolves.toMatchObject({
      stats: {
        products: 0,
        publishedProducts: 0,
        orders: null,
        payments: 0,
        memberships: 0,
        searchConfigurations: 0,
      },
    });
    expect(orderCount).toHaveBeenCalledWith({ where: { tenantId: 'tenant_1' } });
  });

  it('fails closed with not-found when the tenant does not exist', async () => {
    const { service, productCount } = serviceWith([]);

    await expect(detailInPlatformContext(service, 'missing-tenant')).rejects.toMatchObject({
      status: 404,
    });
    expect(productCount).not.toHaveBeenCalled();
  });

  it('rejects overlong tenant detail path identifiers before querying persistence', async () => {
    const { service, findUnique } = serviceWith([]);

    await expect(detailInPlatformContext(service, 'x'.repeat(161))).rejects.toThrow();
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('suspends a tenant atomically and returns the durable audit reference', async () => {
    const {
      service,
      findUnique,
      updateTenant,
      createGovernanceEvent,
      findAccountRole,
      transaction,
    } = serviceWith([]);
    findUnique.mockResolvedValue({
      id: 'tenant_1',
      name: 'Acme Parts',
      status: 'active',
      createdAt: new Date('2026-11-20T10:20:30.000Z'),
      updatedAt: new Date('2026-11-20T10:20:30.000Z'),
    });
    updateTenant.mockResolvedValue({
      id: 'tenant_1',
      name: 'Acme Parts',
      status: 'suspended',
      createdAt: new Date('2026-11-20T10:20:30.000Z'),
      updatedAt: new Date('2026-11-21T10:20:30.000Z'),
      legalName: 'Acme Parts Trading PLC',
      businessForm: 'private_limited_company',
      tinNumber: '0012345678',
      commercialRegistrationNumber: 'CR-AA-2015-04812',
      businessLicenseNumber: 'BL-AA-2026-11843',
      licenseRenewedUntil: new Date('2026-07-07T00:00:00.000Z'),
      verificationStatus: 'verified',
    });
    createGovernanceEvent.mockResolvedValue({
      id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
      action: 'suspend_tenant',
      createdAt: new Date('2026-11-21T10:20:31.000Z'),
    });

    await expect(
      updateStatusInPlatformContext(service, 'tenant_1', {
        status: 'suspended',
        reason: 'Policy violation confirmed',
      }),
    ).resolves.toEqual({
      tenant: {
        id: 'tenant_1',
        name: 'Acme Parts',
        status: 'suspended',
        createdAt: '2026-11-20T10:20:30.000Z',
        updatedAt: '2026-11-21T10:20:30.000Z',
      },
      audit: {
        id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
        action: 'suspend_tenant',
        correlationId: 'corr-123456',
        occurredAt: '2026-11-21T10:20:31.000Z',
      },
    });
    expect(findAccountRole).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ accountId: 'platform-account' }),
      }),
    );
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(updateTenant).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'tenant_1' }, data: { status: 'suspended' } }),
    );
    expect(createGovernanceEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenantId: 'tenant_1',
          actorAccountId: 'platform-account',
          action: 'suspend_tenant',
          previousStatus: 'active',
          nextStatus: 'suspended',
          reason: 'Policy violation confirmed',
          correlationId: 'corr-123456',
        }),
      }),
    );
  });

  it('adds a bounded governance flag atomically and returns the durable audit reference', async () => {
    const {
      service,
      findUnique,
      findGovernanceFlag,
      createGovernanceFlag,
      findManyGovernanceFlags,
      createGovernanceEvent,
      transaction,
    } = serviceWith([]);
    findUnique.mockResolvedValue({ id: 'tenant_1' });
    findGovernanceFlag.mockResolvedValue(null);
    createGovernanceEvent.mockResolvedValue({
      id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
      action: 'add_tenant_flag',
      flag: 'compliance_review',
      createdAt: new Date('2026-11-21T10:20:31.000Z'),
    });
    findManyGovernanceFlags.mockResolvedValue([
      {
        flag: 'compliance_review',
        note: 'Periodic compliance review requested',
        createdAt: new Date('2026-11-21T10:20:31.000Z'),
      },
    ]);

    await expect(
      updateFlagInPlatformContext(service, 'tenant_1', {
        action: 'add',
        flag: 'compliance_review',
        reason: 'Periodic compliance review requested',
      }),
    ).resolves.toEqual({
      governance: {
        flags: [
          {
            code: 'compliance_review',
            note: 'Periodic compliance review requested',
            createdAt: '2026-11-21T10:20:31.000Z',
          },
        ],
      },
      audit: {
        id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
        action: 'add_tenant_flag',
        flag: 'compliance_review',
        correlationId: 'corr-123456',
        occurredAt: '2026-11-21T10:20:31.000Z',
      },
    });
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(createGovernanceFlag).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenantId: 'tenant_1',
          flag: 'compliance_review',
          note: 'Periodic compliance review requested',
          createdByAccountId: 'platform-account',
        }),
      }),
    );
    expect(createGovernanceEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'add_tenant_flag',
          flag: 'compliance_review',
          previousStatus: 'absent',
          nextStatus: 'present',
          correlationId: 'corr-123456',
        }),
      }),
    );
  });

  it('removes an active governance flag atomically and returns the durable audit reference', async () => {
    const {
      service,
      findUnique,
      findGovernanceFlag,
      deleteGovernanceFlag,
      findManyGovernanceFlags,
      createGovernanceEvent,
    } = serviceWith([]);
    findUnique.mockResolvedValue({ id: 'tenant_1' });
    findGovernanceFlag.mockResolvedValue({ tenantId: 'tenant_1' });
    createGovernanceEvent.mockResolvedValue({
      id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
      action: 'remove_tenant_flag',
      flag: 'compliance_review',
      createdAt: new Date('2026-11-21T10:20:31.000Z'),
    });
    findManyGovernanceFlags.mockResolvedValue([]);

    await expect(
      updateFlagInPlatformContext(service, 'tenant_1', {
        action: 'remove',
        flag: 'compliance_review',
        reason: 'Compliance review completed',
      }),
    ).resolves.toMatchObject({
      governance: { flags: [] },
      audit: {
        action: 'remove_tenant_flag',
        flag: 'compliance_review',
        correlationId: 'corr-123456',
      },
    });
    expect(deleteGovernanceFlag).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId_flag: { tenantId: 'tenant_1', flag: 'compliance_review' },
        },
      }),
    );
    expect(createGovernanceEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'remove_tenant_flag',
          flag: 'compliance_review',
          previousStatus: 'present',
          nextStatus: 'absent',
        }),
      }),
    );
  });

  it('rejects a redundant flag transition without writing audit state', async () => {
    const { service, findUnique, findGovernanceFlag, createGovernanceFlag, createGovernanceEvent } =
      serviceWith([]);
    findUnique.mockResolvedValue({ id: 'tenant_1' });
    findGovernanceFlag.mockResolvedValue({ tenantId: 'tenant_1' });

    await expect(
      updateFlagInPlatformContext(service, 'tenant_1', {
        action: 'add',
        flag: 'compliance_review',
        reason: 'Periodic compliance review requested',
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(createGovernanceFlag).not.toHaveBeenCalled();
    expect(createGovernanceEvent).not.toHaveBeenCalled();
  });

  it('fails tenant lifecycle changes closed without act:tenants', async () => {
    const { service, findAccountRole, transaction } = serviceWith([]);
    findAccountRole.mockResolvedValue(null);

    await expect(
      updateStatusInPlatformContext(service, 'tenant_1', {
        status: 'suspended',
        reason: 'Policy violation confirmed',
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects a redundant lifecycle transition without writing audit state', async () => {
    const { service, findUnique, updateTenant, createGovernanceEvent } = serviceWith([]);
    findUnique.mockResolvedValue({
      id: 'tenant_1',
      name: 'Acme Parts',
      status: 'suspended',
      createdAt: new Date('2026-11-20T10:20:30.000Z'),
      updatedAt: new Date('2026-11-21T10:20:30.000Z'),
      legalName: 'Acme Parts Trading PLC',
      businessForm: 'private_limited_company',
      tinNumber: '0012345678',
      commercialRegistrationNumber: 'CR-AA-2015-04812',
      businessLicenseNumber: 'BL-AA-2026-11843',
      licenseRenewedUntil: new Date('2026-07-07T00:00:00.000Z'),
      verificationStatus: 'verified',
    });

    await expect(
      updateStatusInPlatformContext(service, 'tenant_1', {
        status: 'suspended',
        reason: 'Already suspended confirmation',
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(updateTenant).not.toHaveBeenCalled();
    expect(createGovernanceEvent).not.toHaveBeenCalled();
  });

  it('approves a pending tenant onboarding atomically with durable audit evidence', async () => {
    const { service, findUnique, updateTenant, createGovernanceEvent } = serviceWith([]);
    findUnique.mockResolvedValue({
      id: 'tenant_1',
      name: 'New Merchant',
      status: 'pending',
      createdAt: new Date('2026-11-20T10:20:30.000Z'),
      updatedAt: new Date('2026-11-21T10:20:30.000Z'),
      verificationStatus: 'unverified',
    });
    updateTenant.mockResolvedValue({
      id: 'tenant_1',
      name: 'New Merchant',
      status: 'active',
      createdAt: new Date('2026-11-20T10:20:30.000Z'),
      updatedAt: new Date('2026-11-21T10:20:30.000Z'),
    });
    createGovernanceEvent.mockResolvedValue({
      id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
      action: 'approve_tenant_onboarding',
      createdAt: new Date('2026-11-21T10:20:31.000Z'),
    });

    await expect(
      updateStatusInPlatformContext(service, 'tenant_1', {
        status: 'active',
        reason: 'Onboarding approved after review',
      }),
    ).resolves.toMatchObject({
      tenant: { status: 'active' },
      audit: { action: 'approve_tenant_onboarding' },
    });
    expect(createGovernanceEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'approve_tenant_onboarding',
          previousStatus: 'pending',
          nextStatus: 'active',
        }),
      }),
    );
  });

  it('notifies tenant owners by email after an approval commits', async () => {
    const {
      service,
      findUnique,
      updateTenant,
      createGovernanceEvent,
      mailService,
      findManyAccountRoles,
    } = serviceWith([]);
    findUnique.mockResolvedValue({
      id: 'tenant_1',
      name: 'New Merchant',
      status: 'pending',
      createdAt: new Date('2026-11-20T10:20:30.000Z'),
      updatedAt: new Date('2026-11-21T10:20:30.000Z'),
      verificationStatus: 'unverified',
    });
    updateTenant.mockResolvedValue({
      id: 'tenant_1',
      name: 'New Merchant',
      status: 'active',
      createdAt: new Date('2026-11-20T10:20:30.000Z'),
      updatedAt: new Date('2026-11-21T10:20:30.000Z'),
    });
    createGovernanceEvent.mockResolvedValue({
      id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
      action: 'approve_tenant_onboarding',
      createdAt: new Date('2026-11-21T10:20:31.000Z'),
    });
    findManyAccountRoles.mockResolvedValue([
      { account: { identity: { email: 'owner@merchant.test' } } },
    ]);

    await updateStatusInPlatformContext(service, 'tenant_1', {
      status: 'active',
      reason: 'Onboarding approved after review',
    });

    expect(findManyAccountRoles).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          roleCode: 'tenant_owner',
          account: expect.objectContaining({ tenantId: 'tenant_1' }),
        }),
      }),
    );
    expect(mailService.send).toHaveBeenCalledWith(
      expect.objectContaining({
        template: 'tenant_lifecycle',
        message: expect.objectContaining({
          to: 'owner@merchant.test',
          subject: 'Your store New Merchant is approved and ready to sell',
        }),
      }),
    );
  });

  it('rejects invalid lifecycle transitions without writing audit state', async () => {
    const { service, findUnique, updateTenant, createGovernanceEvent } = serviceWith([]);
    findUnique.mockResolvedValue({
      id: 'tenant_1',
      name: 'Acme Parts',
      status: 'rejected',
      createdAt: new Date('2026-11-20T10:20:30.000Z'),
      updatedAt: new Date('2026-11-21T10:20:30.000Z'),
      verificationStatus: 'unverified',
    });

    await expect(
      updateStatusInPlatformContext(service, 'tenant_1', {
        status: 'active',
        reason: 'Attempting to activate a rejected tenant',
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(updateTenant).not.toHaveBeenCalled();
    expect(createGovernanceEvent).not.toHaveBeenCalled();
  });

  it('records a licensing verification decision atomically with durable audit evidence', async () => {
    const {
      service,
      findUnique,
      updateTenant,
      createGovernanceEvent,
      findAccountRole,
      transaction,
    } = serviceWith([]);
    findUnique.mockResolvedValue({
      id: 'tenant_1',
      verificationStatus: 'unverified',
    });
    updateTenant.mockResolvedValue({ id: 'tenant_1' });
    createGovernanceEvent.mockResolvedValue({
      id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
      action: 'verify_tenant_license',
      createdAt: new Date('2026-11-21T10:20:31.000Z'),
    });

    await expect(
      updateVerificationInPlatformContext(service, 'tenant_1', {
        status: 'verified',
        reason: 'TIN and business license validated against registry',
      }),
    ).resolves.toEqual({
      tenantId: 'tenant_1',
      verificationStatus: 'verified',
      audit: {
        id: '01K7E7M9Y2V0S8D6F4G3H2J1K0',
        action: 'verify_tenant_license',
        correlationId: 'corr-123456',
        occurredAt: '2026-11-21T10:20:31.000Z',
      },
    });
    expect(findAccountRole).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ accountId: 'platform-account' }),
      }),
    );
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(updateTenant).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'tenant_1' },
        data: { verificationStatus: 'verified' },
      }),
    );
    expect(createGovernanceEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenantId: 'tenant_1',
          action: 'verify_tenant_license',
          previousStatus: 'unverified',
          nextStatus: 'verified',
        }),
      }),
    );
  });

  it('rejects a redundant verification transition without writing audit state', async () => {
    const { service, findUnique, createGovernanceEvent } = serviceWith([]);
    findUnique.mockResolvedValue({ id: 'tenant_1', verificationStatus: 'verified' });

    await expect(
      updateVerificationInPlatformContext(service, 'tenant_1', {
        status: 'verified',
        reason: 'Repeated verification attempt',
      }),
    ).rejects.toThrow('already verified');
    expect(createGovernanceEvent).not.toHaveBeenCalled();
  });

  it('fails verification changes closed without act:tenants', async () => {
    const { service, findAccountRole, createGovernanceEvent } = serviceWith([]);
    findAccountRole.mockResolvedValue(null);

    await expect(
      updateVerificationInPlatformContext(service, 'tenant_1', {
        status: 'verified',
        reason: 'TIN and business license validated',
      }),
    ).rejects.toThrow('act:tenants');
    expect(createGovernanceEvent).not.toHaveBeenCalled();
  });

  it('rejects invalid lifecycle states, pagination sizes, and reversed date ranges', async () => {
    const { service } = serviceWith([]);

    await expect(service.listTenants({ status: 'deleted' })).rejects.toThrow();
    await expect(service.listTenants({ page_size: '500' })).rejects.toThrow();
    await expect(
      service.listTenants({ created_from: '2026-11-20', created_to: '2026-11-10' }),
    ).rejects.toThrow();
  });
});

describe('TenantAdminService aggregate metrics', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const platformAuth = {
    accountId: 'platform-account',
    identityId: 'platform-identity',
    scope: 'platform',
  } as const;

  it('returns lifecycle distribution and continuous creation trend without tenant identifiers', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T10:30:00.000Z'));
    const { service, tenantGroupBy, queryRaw } = serviceWith([]);
    tenantGroupBy.mockResolvedValue([
      { status: 'active', _count: { _all: 2 } },
      { status: 'pending', _count: { _all: 1 } },
    ]);
    queryRaw.mockResolvedValue([{ date: '2026-12-07', count: 2n }]);

    const result = await service.getTenantMetrics(platformAuth);

    expect(result.total).toBe(3);
    expect(result.byStatus).toEqual([
      { status: 'active', count: 2 },
      { status: 'pending', count: 1 },
    ]);
    expect(result.createdLast30d).toHaveLength(30);
    expect(result.createdLast30d[0]).toEqual({ date: '2026-11-09', count: 0 });
    expect(result.createdLast30d.find((point) => point.date === '2026-12-07')).toEqual({
      date: '2026-12-07',
      count: 2,
    });
    expect(result.createdLast30d.at(-1)).toEqual({ date: '2026-12-08', count: 0 });
    expect(JSON.stringify(result)).not.toContain('tenant_');
  });

  it('requires the platform tenant read permission', async () => {
    const { service, findAccountRole } = serviceWith([]);
    findAccountRole.mockResolvedValue(null);

    await expect(service.getTenantMetrics(platformAuth)).rejects.toThrow('view:tenants');
  });
});
