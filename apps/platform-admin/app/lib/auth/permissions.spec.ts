import { describe, expect, it } from 'vitest';

import { can, createPermissionSet, isAdminResource, permissionCodeFor } from './permissions';

describe('platform admin permission model', () => {
  it('creates stable explicit permission codes', () => {
    expect(permissionCodeFor('view', 'tenants')).toBe('view:tenants');
    expect(permissionCodeFor('act', 'policies')).toBe('act:policies');
  });

  it('allows only exact known permissions', () => {
    const permissions = createPermissionSet(['view:tenants', 'act:policies', '']);

    expect(can(permissions, 'view', 'tenants')).toBe(true);
    expect(can(permissions, 'act', 'policies')).toBe(true);
    expect(can(permissions, 'act', 'tenants')).toBe(false);
    expect(can(['view:*'], 'view', 'tenants')).toBe(false);
    expect(can(undefined, 'view', 'tenants')).toBe(false);
  });

  it('recognizes only the admin resource catalog', () => {
    expect(isAdminResource('tenants')).toBe(true);
    expect(isAdminResource('customer-orders')).toBe(false);
  });
});
