import { describe, expect, it, vi } from 'vitest';

import { TenantAdminService } from './tenant-admin.service';
import type { PrismaService } from '../../prisma/prisma.service';

function serviceWith(rows: unknown[], total = rows.length) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const count = vi.fn().mockResolvedValue(total);
  const service = new TenantAdminService({
    db: { tenant: { findMany, count } },
  } as unknown as PrismaService);
  return { service, findMany, count };
}

describe('TenantAdminService', () => {
  it('lists validated tenants with stable ordering and bounded pagination', async () => {
    const createdAt = new Date('2026-11-20T10:20:30.000Z');
    const { service, findMany, count } = serviceWith([
      { id: 'tenant_1', name: 'Acme Parts', status: 'active', createdAt },
    ]);

    await expect(service.listTenants({ page: '2', page_size: '20' })).resolves.toEqual({
      tenants: [
        {
          id: 'tenant_1',
          name: 'Acme Parts',
          status: 'active',
          createdAt: '2026-11-20T10:20:30.000Z',
        },
      ],
      pagination: { page: 2, pageSize: 20, total: 1, totalPages: 1 },
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 20,
        take: 20,
      }),
    );
    expect(count).toHaveBeenCalledWith({ where: {} });
  });

  it('composes text, status, and inclusive created-date filters', async () => {
    const { service, findMany } = serviceWith([]);

    await service.listTenants({
      q: 'brake',
      status: 'suspended',
      created_from: '2026-11-01',
      created_to: '2026-11-28',
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { name: { contains: 'brake', mode: 'insensitive' } },
            { id: { contains: 'brake', mode: 'insensitive' } },
          ],
          status: 'suspended',
          createdAt: {
            gte: new Date('2026-11-01T00:00:00.000Z'),
            lt: new Date('2026-11-29T00:00:00.000Z'),
          },
        },
      }),
    );
  });

  it('rejects invalid lifecycle states, pagination sizes, and reversed date ranges', async () => {
    const { service } = serviceWith([]);

    await expect(service.listTenants({ status: 'deleted' })).rejects.toThrow();
    await expect(service.listTenants({ page_size: '500' })).rejects.toThrow();
    await expect(
      service.listTenants({ created_from: '2026-11-20', created_to: '2026-11-10' }),
    ).rejects.toThrow();
  });
});
