import { describe, expect, it } from 'vitest';

import { adminQueryKeys, stableQueryKeyPart } from './keys';

describe('adminQueryKeys', () => {
  it('creates stable filter keys regardless of object insertion order', () => {
    expect(adminQueryKeys.tenants({ search: 'brake', page: 2, nested: { b: 2, a: 1 } })).toEqual(
      adminQueryKeys.tenants({ nested: { a: 1, b: 2 }, page: 2, search: 'brake' }),
    );
  });

  it('omits empty filter values from query keys', () => {
    expect(adminQueryKeys.auditEvents({ search: '', page: 1, tenantId: undefined })).toEqual(
      adminQueryKeys.auditEvents({ page: 1 }),
    );
    expect(adminQueryKeys.payments({ tenantId: null, status: 'failed' })).toEqual(
      adminQueryKeys.payments({ status: 'failed' }),
    );
  });

  it('uses consistent resource hierarchy segments', () => {
    expect(adminQueryKeys.tenant('tenant-1')).toEqual([
      'platform-admin',
      'tenants',
      'detail',
      'tenant-1',
    ]);
    expect(adminQueryKeys.auditEvent('event-1')).toEqual([
      'platform-admin',
      'audit',
      'event',
      'event-1',
    ]);
  });

  it('preserves meaningful falsy filter values', () => {
    expect(stableQueryKeyPart({ page: 0, active: false })).toEqual({ page: 0, active: false });
  });

  it('preserves array order because array order is semantically significant', () => {
    expect(stableQueryKeyPart({ values: ['b', 'a'] })).toEqual({ values: ['b', 'a'] });
  });
});
