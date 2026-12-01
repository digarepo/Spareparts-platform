import { describe, expect, it } from 'vitest';

import { AdminRolesListResponseSchema } from './roles';

describe('admin roles contracts', () => {
  it('validates the platform-safe roles and permissions matrix response', () => {
    expect(
      AdminRolesListResponseSchema.safeParse({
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
        ],
      }).success,
    ).toBe(true);
  });

  it('rejects malformed roles and negative member counts', () => {
    expect(
      AdminRolesListResponseSchema.safeParse({
        roles: [
          {
            code: '',
            name: 'Platform administrator',
            description: null,
            permissions: [],
            memberCount: 0,
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      AdminRolesListResponseSchema.safeParse({
        roles: [
          {
            code: 'platform_admin',
            name: 'Platform administrator',
            description: null,
            permissions: [],
            memberCount: -1,
          },
        ],
      }).success,
    ).toBe(false);
  });
});
