import { describe, expect, it } from 'vitest';

import { merchantQueryKeys, stableQueryKeyPart } from './keys';

describe('merchantQueryKeys', () => {
  it('creates stable filter keys regardless of object insertion order', () => {
    expect(
      merchantQueryKeys.products({ search: 'brake', page: 2, nested: { b: 2, a: 1 } }),
    ).toEqual(merchantQueryKeys.products({ nested: { a: 1, b: 2 }, page: 2, search: 'brake' }));
  });

  it('omits empty filter values from query keys', () => {
    expect(merchantQueryKeys.products({ search: '', page: 1, status: undefined })).toEqual(
      merchantQueryKeys.products({ page: 1 }),
    );
    expect(merchantQueryKeys.staff({ search: '', page: 1, role: null })).toEqual(
      merchantQueryKeys.staff({ page: 1 }),
    );
  });

  it('uses consistent merchant resource hierarchy segments', () => {
    expect(merchantQueryKeys.product('product-1')).toEqual([
      'merchant-dashboard',
      'catalog',
      'products',
      'detail',
      'product-1',
    ]);
    expect(merchantQueryKeys.staffMember('staff-1')).toEqual([
      'merchant-dashboard',
      'staff',
      'detail',
      'staff-1',
    ]);
  });

  it('preserves meaningful falsy filter values', () => {
    expect(stableQueryKeyPart({ page: 0, active: false })).toEqual({ page: 0, active: false });
  });

  it('preserves array order because array order is semantically significant', () => {
    expect(stableQueryKeyPart({ values: ['b', 'a'] })).toEqual({ values: ['b', 'a'] });
  });
});
