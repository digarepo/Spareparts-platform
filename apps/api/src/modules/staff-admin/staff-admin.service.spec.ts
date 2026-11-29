import { describe, expect, it, vi } from 'vitest';

import type { AuthService } from '../../auth/auth.service';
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
