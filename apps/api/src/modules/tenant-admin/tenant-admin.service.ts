import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AdminTenantListQuerySchema,
  AdminTenantDetailParamsSchema,
  AdminTenantDetailResponseSchema,
  AdminTenantListResponseSchema,
  type AdminTenantDetailResponse,
  type AdminTenantListResponse,
} from '@spareparts/contracts/admin';

import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';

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
  private readonly logger = new Logger(TenantAdminService.name);

  /**
   * Creates the tenant-administration service.
   *
   * @param prisma - Nest-managed Prisma client boundary.
   */
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Collects one aggregate-count group inside an RLS-scoped transaction.
   *
   * @param tenantId - Tenant whose aggregates are being collected.
   * @param metric - Stable platform-safe metric-group key used for operational diagnostics.
   * @param collect - Count operations executed on the RLS-scoped transaction client.
   * @returns The aggregate group, or `null` when unavailable; zero remains a valid count.
   */
  private async collectAggregateGroup<Shape>(
    tenantId: string,
    metric: string,
    collect: (tx: Prisma.TransactionClient) => Promise<Shape>,
  ): Promise<Shape | null> {
    try {
      return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) =>
        collect(txUnknown as Prisma.TransactionClient),
      );
    } catch (error) {
      this.logger.warn('Tenant aggregate count unavailable', {
        tenantId,
        metric,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      return null;
    }
  }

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

  /**
   * Returns one platform-safe tenant detail with aggregate-only operational counts.
   *
   * @param tenantId - Tenant identifier supplied by the authenticated platform route.
   * @returns Contract-validated tenant detail, or a not-found exception when absent.
   */
  async getTenantDetail(tenantId: string): Promise<AdminTenantDetailResponse> {
    const safeTenantId = AdminTenantDetailParamsSchema.parse({ tenantId }).tenantId;
    const tenant = await this.prisma.db.tenant.findUnique({
      where: { id: safeTenantId },
      select: { id: true, name: true, status: true, createdAt: true, updatedAt: true },
    });
    if (!tenant) throw new NotFoundException('Tenant not found');

    const [catalogStats, orderCount, paymentCount, accessAndSearchStats] = await Promise.all([
      this.collectAggregateGroup(safeTenantId, 'catalog', async (tx) => ({
        products: await tx.product.count({ where: { tenantId: safeTenantId } }),
        publishedProducts: await tx.product.count({
          where: { tenantId: safeTenantId, status: 'published' },
        }),
      })),
      this.collectAggregateGroup(safeTenantId, 'orders', async (tx) =>
        tx.order.count({ where: { tenantId: safeTenantId } }),
      ),
      this.collectAggregateGroup(safeTenantId, 'payments', async (tx) =>
        tx.payment.count({ where: { tenantId: safeTenantId } }),
      ),
      this.collectAggregateGroup(safeTenantId, 'accessAndSearch', async (tx) => ({
        memberships: await tx.tenantMembership.count({ where: { tenantId: safeTenantId } }),
        searchConfigurations: await tx.searchRelevanceConfig.count({
          where: { tenantId: safeTenantId, status: 'active' },
        }),
      })),
    ]);

    return AdminTenantDetailResponseSchema.parse({
      tenant: {
        id: tenant.id,
        name: tenant.name,
        status: tenant.status,
        createdAt: tenant.createdAt.toISOString(),
        updatedAt: tenant.updatedAt.toISOString(),
      },
      governance: { flags: tenant.status === 'suspended' ? ['suspended'] : [] },
      stats: {
        products: catalogStats?.products ?? null,
        publishedProducts: catalogStats?.publishedProducts ?? null,
        orders: orderCount,
        payments: paymentCount,
        memberships: accessAndSearchStats?.memberships ?? null,
        searchConfigurations: accessAndSearchStats?.searchConfigurations ?? null,
      },
    });
  }
}
