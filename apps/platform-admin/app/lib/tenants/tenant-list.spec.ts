import { describe, expect, it } from 'vitest';

import {
  adminTenantListFilters,
  adminTenantsQueryOptions,
  parseAdminTenantListSearchParams,
} from './tenant-list';

describe('tenant-list URL state', () => {
  it('parses supported filters and one-based pagination from shareable URLs', () => {
    expect(
      parseAdminTenantListSearchParams(
        new URLSearchParams(
          'q=brake&status=suspended&created_from=2026-11-01&created_to=2026-11-28&page=2&page_size=20',
        ),
      ),
    ).toEqual({
      query: 'brake',
      status: 'suspended',
      createdFrom: '2026-11-01',
      createdTo: '2026-11-28',
      pageIndex: 1,
      pageSize: 20,
    });
  });

  it('ignores malformed, unsupported, or unsafe URL state', () => {
    expect(
      parseAdminTenantListSearchParams(
        new URLSearchParams(
          'status=deleted&created_from=2026-02-31&created_to=2026-99-99&page=-2&page_size=500',
        ),
      ),
    ).toEqual({
      query: '',
      status: '',
      createdFrom: '',
      createdTo: '',
      pageIndex: 0,
      pageSize: 10,
    });
  });

  it('converts normalized state to stable backend filter values', () => {
    expect(
      adminTenantListFilters({
        query: 'brake',
        status: 'active',
        createdFrom: '2026-11-01',
        createdTo: '2026-11-28',
        pageIndex: 1,
        pageSize: 20,
      }),
    ).toEqual({
      q: 'brake',
      status: 'active',
      createdFrom: '2026-11-01',
      createdTo: '2026-11-28',
      page: 2,
      pageSize: 20,
    });
  });

  it('creates distinct stable query keys for distinct URL-filter states', () => {
    const first = adminTenantsQueryOptions({
      query: 'brake',
      status: '',
      createdFrom: '',
      createdTo: '',
      pageIndex: 0,
      pageSize: 10,
    });
    const second = adminTenantsQueryOptions({
      query: 'engine',
      status: '',
      createdFrom: '',
      createdTo: '',
      pageIndex: 0,
      pageSize: 10,
    });

    expect(first.queryKey).not.toEqual(second.queryKey);
  });
});
