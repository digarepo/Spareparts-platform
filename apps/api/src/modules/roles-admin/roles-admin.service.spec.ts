import { describe, expect, it, vi } from 'vitest';

import type { AuthService } from '../../auth/auth.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { RolesAdminService } from './roles-admin.service';

const platformAuth = {
  accountId: '01M8JBT2VY64A0HG40AY1SN3NF',
  identityId: '01M8JBT2VY64A0HG40AY1SN3NE',
  scope: 'platform' as const,
};

function serviceWith(roles: unknown[]) {
  const findMany = vi.fn().mockResolvedValue(roles);
  const getAuthorizationContext = vi.fn().mockResolvedValue({
    roles: ['platform_admin'],
    permissions: ['view:roles'],
  });
  const service = new RolesAdminService(
    { db: { role: { findMany } } } as unknown as PrismaService,
    { getAuthorizationContext } as unknown as AuthService,
  );
  return { service, findMany, getAuthorizationContext };
}

describe('RolesAdminService', () => {
  it('lists platform roles with ordered permissions and member counts', async () => {
    const { service, findMany } = serviceWith([
      {
        code: 'platform_admin',
        name: 'Platform administrator',
        description: 'Full platform governance access',
        rolePermissions: [
          {
            permission: {
              code: 'act:staff',
              action: 'act',
              description: 'Perform staff governance actions',
            },
          },
          {
            permission: { code: 'view:staff', action: 'view', description: null },
          },
        ],
        _count: { accountRoles: 3 },
      },
      {
        code: 'platform_auditor',
        name: 'Platform Auditor',
        description: null,
        rolePermissions: [],
        _count: { accountRoles: 0 },
      },
    ]);

    await expect(service.listRoles(platformAuth)).resolves.toEqual({
      roles: [
        {
          code: 'platform_admin',
          name: 'Platform administrator',
          description: 'Full platform governance access',
          permissions: [
            {
              code: 'act:staff',
              action: 'act',
              description: 'Perform staff governance actions',
            },
            { code: 'view:staff', action: 'view', description: null },
          ],
          memberCount: 3,
        },
        {
          code: 'platform_auditor',
          name: 'Platform Auditor',
          description: null,
          permissions: [],
          memberCount: 0,
        },
      ],
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { scopeCode: 'platform' } }),
    );
  });

  it('fails closed when the verified account lacks view:roles', async () => {
    const { service, findMany, getAuthorizationContext } = serviceWith([]);
    getAuthorizationContext.mockResolvedValue({ roles: ['support_operator'], permissions: [] });

    await expect(service.listRoles(platformAuth)).rejects.toMatchObject({
      status: 403,
      message: 'The view:roles permission is required',
    });
    expect(findMany).not.toHaveBeenCalled();
  });
});
