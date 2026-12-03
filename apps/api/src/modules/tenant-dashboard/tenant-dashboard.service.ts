import { Injectable } from '@nestjs/common';
import { TenantDashboardResponseSchema } from '@spareparts/contracts';
import type { TenantDashboardResponse } from '@spareparts/contracts';

import { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../prisma/auth-context.extension';

/**
 * Computes the tenant dashboard snapshot server-side for exactly one tenant.
 *
 * @remarks
 * RLS isolates every read to the caller's tenant; the queries here only need
 * the verified tenant context, never client-supplied tenant input. Monetary
 * figures derive from succeeded payment-session splits (the tenant's actual
 * share), never from order totals alone.
 */
@Injectable()
export class TenantDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Aggregates the action-first and pulse metrics for one tenant.
   *
   * @param auth - Verified tenant authentication context.
   * @returns The contract-validated dashboard snapshot.
   */
  async getDashboard(auth: AuthContext): Promise<TenantDashboardResponse> {
    if (auth.scope !== 'tenant' || !auth.tenantId) {
      throw new Error('Tenant dashboard requires a tenant context');
    }
    const tenantId = auth.tenantId;
    const now = new Date();
    const startOfToday = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const sevenDaysAgo = new Date(startOfToday.getTime() - 6 * 24 * 60 * 60 * 1000);

    const [
      tenantActivationProfile,
      activeComplianceDocumentCount,
      productGroups,
      orderGroups,
      deliveredLast7d,
      fulfillmentGroups,
      inventoryRows,
      revenueRows,
      paymentOutcomeRows,
    ] = await Promise.all([
      this.prisma.db.tenant.findUnique({
        where: { id: tenantId },
        select: {
          legalName: true,
          businessForm: true,
          tinNumber: true,
          commercialRegistrationNumber: true,
          businessLicenseNumber: true,
          licenseRenewedUntil: true,
        },
      }),
      this.prisma.db.tenantComplianceDocument.count({
        where: { tenantId, status: 'active', deletedAt: null },
      }),
      this.prisma.db.product.groupBy({
        by: ['status'],
        where: { tenantId },
        _count: { _all: true },
      }),
      this.prisma.db.order.groupBy({
        by: ['status'],
        where: { tenantId },
        _count: { _all: true },
      }),
      this.prisma.db.order.count({
        where: { tenantId, status: 'delivered', createdAt: { gte: sevenDaysAgo } },
      }),
      this.prisma.db.fulfillment.groupBy({
        by: ['status'],
        where: { tenantId },
        _count: { _all: true },
      }),
      this.prisma.db.inventoryItem.findMany({
        where: { tenantId, isActive: true, isSellable: true },
        select: {
          catalogVariantId: true,
          onHandQuantity: true,
          reservedQuantity: true,
          allocatedQuantity: true,
          lowStockThreshold: true,
        },
      }),
      this.prisma.db.$queryRaw<Array<{ currency: string; bucket: string; total: bigint }>>`
        SELECT s.currency,
               CASE WHEN s.created_at >= ${startOfToday} THEN 'today' ELSE 'week' END AS bucket,
               SUM(s.amount_minor) AS total
        FROM payment_session_splits s
        JOIN payment_sessions p ON p.id = s.payment_session_id
        WHERE s.tenant_id = ${tenantId}
          AND p.status = 'succeeded'
          AND s.created_at >= ${sevenDaysAgo}
        GROUP BY s.currency, bucket
      `,
      this.prisma.db.$queryRaw<Array<{ status: string; count: bigint }>>`
        SELECT p.status, COUNT(DISTINCT p.id) AS count
        FROM payment_sessions p
        JOIN payment_session_splits s ON s.payment_session_id = p.id
        WHERE s.tenant_id = ${tenantId}
          AND p.created_at >= ${sevenDaysAgo}
        GROUP BY p.status
      `,
    ]);

    const byOrderStatus: Record<string, number> = {};
    for (const group of orderGroups) {
      byOrderStatus[group.status] = group._count._all;
    }
    const openCount =
      (byOrderStatus['pending'] ?? 0) +
      (byOrderStatus['confirmed'] ?? 0) +
      (byOrderStatus['processing'] ?? 0);
    const inTransitCount = byOrderStatus['shipped'] ?? 0;
    const totalCount = orderGroups.reduce((sum, group) => sum + group._count._all, 0);

    const byFulfillmentStatus: Record<string, number> = {};
    for (const group of fulfillmentGroups) {
      byFulfillmentStatus[group.status] = group._count._all;
    }
    const awaitingProcessingCount = byFulfillmentStatus['created'] ?? 0;
    const inProgressCount =
      (byFulfillmentStatus['picked'] ?? 0) + (byFulfillmentStatus['packed'] ?? 0);

    let lowStockCount = 0;
    let outOfStockCount = 0;
    const lowStockItems: Array<{
      catalogVariantId: string;
      availableQuantity: number;
      lowStockThreshold: number | null;
    }> = [];
    for (const item of inventoryRows) {
      const available = item.onHandQuantity - item.reservedQuantity - item.allocatedQuantity;
      if (available <= 0) {
        outOfStockCount += 1;
      }
      if (item.lowStockThreshold !== null && available <= item.lowStockThreshold) {
        lowStockCount += 1;
        lowStockItems.push({
          catalogVariantId: item.catalogVariantId,
          availableQuantity: available,
          lowStockThreshold: item.lowStockThreshold,
        });
      }
    }
    lowStockItems.sort((a, b) => a.availableQuantity - b.availableQuantity);

    const revenueToday = new Map<string, bigint>();
    const revenueWeek = new Map<string, bigint>();
    for (const row of revenueRows) {
      revenueWeek.set(row.currency, (revenueWeek.get(row.currency) ?? BigInt(0)) + row.total);
      if (row.bucket === 'today') {
        revenueToday.set(row.currency, (revenueToday.get(row.currency) ?? BigInt(0)) + row.total);
      }
    }
    const toArray = (map: Map<string, bigint>) =>
      [...map.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([currency, total]) => ({ currency, amountMinor: total.toString() }));

    let succeededLast7d = 0;
    let failedLast7d = 0;
    for (const row of paymentOutcomeRows) {
      const count = Number(row.count);
      if (row.status === 'succeeded') succeededLast7d = count;
      if (row.status === 'failed' || row.status === 'expired') failedLast7d += count;
    }
    const attemptedLast7d = succeededLast7d + failedLast7d;

    if (!tenantActivationProfile) {
      throw new Error('Tenant activation profile not found');
    }
    const complianceProfileComplete = Boolean(
      tenantActivationProfile.legalName?.trim() &&
      tenantActivationProfile.businessForm &&
      tenantActivationProfile.tinNumber?.trim() &&
      tenantActivationProfile.commercialRegistrationNumber?.trim() &&
      tenantActivationProfile.businessLicenseNumber?.trim() &&
      tenantActivationProfile.licenseRenewedUntil,
    );
    const byProductStatus: Record<string, number> = {};
    for (const group of productGroups) {
      byProductStatus[group.status] = group._count._all;
    }
    const productCount = productGroups.reduce((sum, group) => sum + group._count._all, 0);
    const publishedProductCount = byProductStatus['published'] ?? 0;
    const setupComplete =
      complianceProfileComplete &&
      activeComplianceDocumentCount > 0 &&
      productCount > 0 &&
      publishedProductCount > 0;

    return TenantDashboardResponseSchema.parse({
      generatedAt: now.toISOString(),
      activation: {
        complianceProfileComplete,
        activeComplianceDocumentCount,
        productCount,
        publishedProductCount,
        setupComplete,
      },
      orders: {
        openCount,
        inTransitCount,
        deliveredLast7dCount: deliveredLast7d,
        totalCount,
        byStatus: byOrderStatus,
      },
      revenue: {
        today: toArray(revenueToday),
        last7d: toArray(revenueWeek),
      },
      inventory: {
        lowStockCount,
        outOfStockCount,
        lowStockItems: lowStockItems.slice(0, 5),
      },
      fulfillment: {
        awaitingProcessingCount,
        inProgressCount,
        byStatus: byFulfillmentStatus,
      },
      payments: {
        succeededLast7dCount: succeededLast7d,
        failedLast7dCount: failedLast7d,
        successRateLast7d: attemptedLast7d > 0 ? succeededLast7d / attemptedLast7d : null,
      },
    });
  }
}
