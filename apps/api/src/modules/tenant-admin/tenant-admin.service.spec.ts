import { describe, expect, it, vi } from 'vitest';

import { TenantAdminService } from './tenant-admin.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';

function serviceWith(rows: unknown[], total = rows.length) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const count = vi.fn().mockResolvedValue(total);
  const findUnique = vi.fn().mockResolvedValue(null);
  const updateTenant = vi.fn();
  const createGovernanceEvent = vi.fn();
  const findAccountRole = vi.fn().mockResolvedValue({ id: 'account-role' });
  const productCount = vi.fn().mockResolvedValue(0);
  const orderCount = vi.fn().mockResolvedValue(0);
  const paymentCount = vi.fn().mockResolvedValue(0);
  const membershipCount = vi.fn().mockResolvedValue(0);
  const searchConfigurationCount = vi.fn().mockResolvedValue(0);
  const modelDelegates = {
    tenant: { findMany, count, findUnique, update: updateTenant },
    tenantGovernanceEvent: { create: createGovernanceEvent },
    accountRole: { findFirst: findAccountRole },
    product: { count: productCount },
    order: { count: orderCount },
    payment: { count: paymentCount },
    tenantMembership: { count: membershipCount },
    searchRelevanceConfig: { count: searchConfigurationCount },
  };
  const executeRaw = vi.fn().mockResolvedValue(0);
  const transaction = vi
    .fn()
    .mockImplementation(async (operation: (tx: unknown) => Promise<unknown>) =>
      operation({ ...modelDelegates, $executeRaw: executeRaw }),
    );
  const service = new TenantAdminService({
    db: { ...modelDelegates, $transaction: transaction },
  } as unknown as PrismaService);
  return {
    service,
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
    findAccountRole,
    transaction,
    executeRaw,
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
    } = serviceWith([]);
    findUnique.mockResolvedValue({
      id: 'tenant_1',
      name: 'Acme Parts',
      status: 'suspended',
      createdAt: new Date('2026-11-20T10:20:30.000Z'),
      updatedAt: new Date('2026-11-21T10:20:30.000Z'),
    });
    productCount.mockResolvedValueOnce(8).mockResolvedValueOnce(5);
    orderCount.mockResolvedValue(20);
    paymentCount.mockResolvedValue(18);
    membershipCount.mockResolvedValue(3);
    searchConfigurationCount.mockResolvedValue(2);

    await expect(detailInPlatformContext(service, 'tenant_1')).resolves.toEqual({
      tenant: {
        id: 'tenant_1',
        name: 'Acme Parts',
        status: 'suspended',
        createdAt: '2026-11-20T10:20:30.000Z',
        updatedAt: '2026-11-21T10:20:30.000Z',
      },
      governance: { flags: ['suspended'] },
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
    });

    await detailInPlatformContext(service, 'tenant_1');

    expect(transaction).toHaveBeenCalledTimes(4);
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

  it('rejects invalid lifecycle states, pagination sizes, and reversed date ranges', async () => {
    const { service } = serviceWith([]);

    await expect(service.listTenants({ status: 'deleted' })).rejects.toThrow();
    await expect(service.listTenants({ page_size: '500' })).rejects.toThrow();
    await expect(
      service.listTenants({ created_from: '2026-11-20', created_to: '2026-11-10' }),
    ).rejects.toThrow();
  });
});
