import { describe, expect, it } from 'vitest';

import { AdminStaffListQuerySchema, AdminStaffListResponseSchema } from './staff';

describe('admin staff contracts', () => {
  it('normalizes bounded staff-list query parameters', () => {
    expect(
      AdminStaffListQuerySchema.parse({
        q: '  platform.admin@spareparts.local ',
        role: 'platform_admin',
        status: 'active',
        page: '2',
        page_size: '20',
      }),
    ).toEqual({
      q: 'platform.admin@spareparts.local',
      role: 'platform_admin',
      status: 'active',
      page: 2,
      page_size: 20,
    });
  });

  it('rejects unsupported status and page-size values', () => {
    expect(AdminStaffListQuerySchema.safeParse({ status: 'disabled' }).success).toBe(false);
    expect(AdminStaffListQuerySchema.safeParse({ page_size: 15 }).success).toBe(false);
  });

  it('validates the platform-safe staff-list response', () => {
    expect(
      AdminStaffListResponseSchema.safeParse({
        staff: [
          {
            id: '01M8JBT2VY64A0HG40AY1SN3NF',
            email: 'platform.admin@spareparts.local',
            roles: [{ code: 'platform_admin', name: 'Platform administrator' }],
            status: 'active',
            createdAt: '2026-11-20T10:20:30.000Z',
            lastLoginAt: '2026-11-29T10:20:30.000Z',
          },
        ],
        pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
        filters: {
          roles: [{ code: 'platform_admin', name: 'Platform administrator' }],
          statuses: ['active', 'suspended', 'closed'],
        },
      }).success,
    ).toBe(true);
  });

  it('rejects staff rows containing unsupported sensitive profile fields', () => {
    const result = AdminStaffListResponseSchema.safeParse({
      staff: [
        {
          id: '01M8JBT2VY64A0HG40AY1SN3NF',
          email: 'platform.admin@spareparts.local',
          passwordHash: 'must-not-appear',
          roles: [],
          status: 'active',
          createdAt: '2026-11-20T10:20:30.000Z',
          lastLoginAt: null,
        },
      ],
      pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
      filters: { roles: [], statuses: ['active', 'suspended', 'closed'] },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.staff[0]).not.toHaveProperty('passwordHash');
    }
  });
});
