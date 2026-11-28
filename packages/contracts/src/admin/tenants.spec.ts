import { describe, expect, it } from 'vitest';

import { AdminTenantListQuerySchema, AdminTenantListResponseSchema } from './tenants';

describe('admin tenant contracts', () => {
  it('applies bounded list pagination defaults', () => {
    expect(AdminTenantListQuerySchema.parse({})).toEqual({ page: 1, page_size: 10 });
  });

  it('accepts supported filters and coerces bounded pagination values', () => {
    expect(
      AdminTenantListQuerySchema.parse({
        q: 'brake',
        status: 'active',
        created_from: '2026-11-01',
        created_to: '2026-11-28',
        page: '2',
        page_size: '20',
      }),
    ).toEqual({
      q: 'brake',
      status: 'active',
      created_from: '2026-11-01',
      created_to: '2026-11-28',
      page: 2,
      page_size: 20,
    });
  });

  it('rejects unsafe lifecycle states, unbounded page sizes, and reversed dates', () => {
    expect(AdminTenantListQuerySchema.safeParse({ status: 'deleted' }).success).toBe(false);
    expect(AdminTenantListQuerySchema.safeParse({ page_size: '500' }).success).toBe(false);
    expect(AdminTenantListQuerySchema.safeParse({ created_from: '2026-02-31' }).success).toBe(
      false,
    );
    expect(
      AdminTenantListQuerySchema.safeParse({
        created_from: '2026-11-20',
        created_to: '2026-11-10',
      }).success,
    ).toBe(false);
  });

  it('validates the minimal platform-safe tenant-list response shape', () => {
    expect(
      AdminTenantListResponseSchema.safeParse({
        tenants: [
          {
            id: 'tenant_1',
            name: 'Acme Parts',
            status: 'active',
            createdAt: '2026-11-20T10:20:30.000Z',
          },
        ],
        pagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
      }).success,
    ).toBe(true);
  });
});
