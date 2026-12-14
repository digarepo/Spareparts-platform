import { describe, expect, it } from 'vitest';

import { adminStaffListFilters, parseAdminStaffListSearchParams } from './staff-list';

describe('admin staff list URL state', () => {
  it('parses supported search, role, status, and pagination parameters', () => {
    expect(
      parseAdminStaffListSearchParams(
        new URLSearchParams(
          'q=platform.admin&role=platform_admin&status=active&page=2&page_size=20',
        ),
      ),
    ).toEqual({
      query: 'platform.admin',
      role: 'platform_admin',
      status: 'active',
      pageIndex: 1,
      pageSize: 20,
    });
  });

  it('drops malformed filters while preserving valid pagination', () => {
    expect(
      parseAdminStaffListSearchParams(
        new URLSearchParams('role=<script>&status=disabled&page=2&page_size=15'),
      ),
    ).toEqual({
      query: '',
      role: '',
      status: '',
      pageIndex: 1,
      pageSize: 10,
    });
  });

  it('maps normalized state to stable backend filters', () => {
    expect(
      adminStaffListFilters({
        query: 'platform.admin',
        role: 'platform_admin',
        status: 'suspended',
        pageIndex: 1,
        pageSize: 20,
      }),
    ).toEqual({
      q: 'platform.admin',
      role: 'platform_admin',
      status: 'suspended',
      page: 2,
      pageSize: 20,
    });
  });
});
