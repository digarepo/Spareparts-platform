import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AdminTenantListQuerySchema,
  AdminTenantListResponseSchema,
  type AdminTenantListResponse,
} from '@spareparts/contracts/admin';

import { PrismaService } from '../../prisma/prisma.service';

function firstQueryValue(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

function normalizeQueryInput(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(
    Object.entries(input as Record<string, unknown>).map(([key, value]) => [
      key,
      firstQueryValue(value),
    ]),
  );
}

function utcStartOfDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function utcExclusiveEndOfDate(value: string): Date {
  const date = utcStartOfDate(value);
  date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

/** Read-only platform tenant directory application service. */
@Injectable()
export class TenantAdminService {
  /**
   * Creates the tenant-administration service.
   *
   * @param prisma - Nest-managed Prisma client boundary.
   */
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Lists tenants using validated platform-safe filters and bounded pagination.
   *
   * @param input - Raw HTTP query-string input.
   * @returns A contract-validated tenant-list response.
   */
  async listTenants(input: unknown): Promise<AdminTenantListResponse> {
    const query = AdminTenantListQuerySchema.parse(normalizeQueryInput(input));
    const where: Prisma.TenantWhereInput = {};

    if (query.q) {
      where.OR = [
        { name: { contains: query.q, mode: 'insensitive' } },
        { id: { contains: query.q, mode: 'insensitive' } },
      ];
    }
    if (query.status) where.status = query.status;
    if (query.created_from || query.created_to) {
      where.createdAt = {};
      if (query.created_from) where.createdAt.gte = utcStartOfDate(query.created_from);
      if (query.created_to) where.createdAt.lt = utcExclusiveEndOfDate(query.created_to);
    }

    const [rows, total] = await Promise.all([
      this.prisma.db.tenant.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.page_size,
        take: query.page_size,
        select: { id: true, name: true, status: true, createdAt: true },
      }),
      this.prisma.db.tenant.count({ where }),
    ]);

    return AdminTenantListResponseSchema.parse({
      tenants: rows.map((tenant) => ({
        id: tenant.id,
        name: tenant.name,
        status: tenant.status,
        createdAt: tenant.createdAt.toISOString(),
      })),
      pagination: {
        page: query.page,
        pageSize: query.page_size,
        total,
        totalPages: Math.ceil(total / query.page_size),
      },
    });
  }
}
