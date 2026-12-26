import { BadRequestException, Injectable } from '@nestjs/common';
import {
  TenantDashboardResponseSchema,
  TenantDashboardTrendsQuerySchema,
  TenantDashboardTrendsResponseSchema,
} from '@spareparts/contracts';
import type {
  TenantDashboardResponse,
  TenantDashboardTrendsResponse,
  TenantDashboardTrendsWindow,
} from '@spareparts/contracts';

import { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../prisma/auth-context.extension';

const DAY_MS = 24 * 60 * 60 * 1000;

const TREND_WINDOW_DAYS: Record<TenantDashboardTrendsWindow, number> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
};

function utcDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Africa/Addis_Ababa business-day boundary arithmetic. Ethiopia is fixed UTC+3
 * with no daylight-saving variation, so the offset arithmetic is exact. Tenant
 * reporting days follow the merchant's business day, not UTC calendar days.
 */
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;

function eatDayStartUtc(date: Date): Date {
  const shifted = new Date(date.getTime() + EAT_OFFSET_MS);
  const eatCalendarMidnightAsUtc = Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate(),
  );
  return new Date(eatCalendarMidnightAsUtc - EAT_OFFSET_MS);
}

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
    const startOfToday = eatDayStartUtc(now);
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
        where: { tenantId, status: 'completed', createdAt: { gte: sevenDaysAgo } },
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
      // Revenue unions the two disjoint settled-cash evidence sources: online
      // provider settlements and merchant-recorded cash collections. The
      // anti-join guards against double counting if an order ever carries both
      // evidences; the online settlement then owns the order.
      this.prisma.db.$queryRaw<Array<{ currency: string; bucket: string; total: bigint | string }>>`
        SELECT currency, bucket, SUM(total) AS total
        FROM (
          SELECT s.currency,
                 CASE WHEN p.updated_at >= ${startOfToday} THEN 'today' ELSE 'week' END AS bucket,
                 SUM(s.amount_minor) AS total
          FROM payment_session_splits s
          JOIN payment_sessions p ON p.id = s.payment_session_id
          WHERE s.tenant_id = ${tenantId}
            AND p.status = 'succeeded'
            AND p.updated_at >= ${sevenDaysAgo}
          GROUP BY s.currency, bucket
          UNION ALL
          SELECT c.currency,
                 CASE WHEN c.collected_at >= ${startOfToday} THEN 'today' ELSE 'week' END AS bucket,
                 SUM(c.collected_amount_minor) AS total
          FROM order_payment_collections c
          WHERE c.tenant_id = ${tenantId}
            AND c.status = 'recorded'
            AND c.collected_at >= ${sevenDaysAgo}
            AND NOT EXISTS (
              SELECT 1
              FROM payment_session_splits s2
              JOIN payment_sessions p2 ON p2.id = s2.payment_session_id
              WHERE s2.order_id = c.order_id
                AND p2.status = 'succeeded'
            )
          GROUP BY c.currency, bucket
        ) settled
        GROUP BY currency, bucket
      `,
      this.prisma.db.$queryRaw<Array<{ status: string; count: bigint }>>`
        SELECT p.status, COUNT(DISTINCT p.id) AS count
        FROM payment_sessions p
        JOIN payment_session_splits s ON s.payment_session_id = p.id
        WHERE s.tenant_id = ${tenantId}
          AND p.updated_at >= ${sevenDaysAgo}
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
      (byOrderStatus['in_progress'] ?? 0);
    const toConfirmCount = byOrderStatus['pending'] ?? 0;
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
      const total = BigInt(row.total);
      revenueWeek.set(row.currency, (revenueWeek.get(row.currency) ?? BigInt(0)) + total);
      if (row.bucket === 'today') {
        revenueToday.set(row.currency, (revenueToday.get(row.currency) ?? BigInt(0)) + total);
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
        toConfirmCount,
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

  /**
   * Aggregates bounded daily trend series for one tenant.
   *
   * @remarks Dates use Africa/Addis_Ababa business-day boundaries, the
   * merchant's operating day. Missing days are returned as
   * explicit zero points; the client never interpolates or fabricates activity.
   * Revenue remains separated by currency.
   *
   * @param input - Raw query-string input carrying the bounded trend window.
   * @param auth - Verified tenant authentication context.
   * @returns The contract-validated dashboard trend response.
   */
  async getTrends(input: unknown, auth: AuthContext): Promise<TenantDashboardTrendsResponse> {
    if (auth.scope !== 'tenant' || !auth.tenantId) {
      throw new Error('Tenant dashboard requires a tenant context');
    }
    const parsed = TenantDashboardTrendsQuerySchema.safeParse(input ?? {});
    if (!parsed.success) {
      throw new BadRequestException('Invalid dashboard trend window');
    }

    const tenantId = auth.tenantId;
    const now = new Date();
    const endOfToday = eatDayStartUtc(now);
    const dayCount = TREND_WINDOW_DAYS[parsed.data.window];
    const start = new Date(endOfToday.getTime() - (dayCount - 1) * DAY_MS);
    const endExclusive = new Date(endOfToday.getTime() + DAY_MS);
    const eatDateString = (date: Date) =>
      utcDateString(new Date(date.getTime() + EAT_OFFSET_MS));
    const dates = Array.from({ length: dayCount }, (_, index) =>
      eatDateString(new Date(start.getTime() + index * DAY_MS)),
    );

    const [revenueRows, orderRows, paymentOutcomeRows] = await Promise.all([
      this.prisma.db.$queryRaw<Array<{ date: string; currency: string; total: bigint | string }>>`
        SELECT date, currency, SUM(total) AS total
        FROM (
          SELECT TO_CHAR((p.updated_at AT TIME ZONE 'Africa/Addis_Ababa')::date, 'YYYY-MM-DD') AS date,
                 s.currency,
                 SUM(s.amount_minor) AS total
          FROM payment_session_splits s
          JOIN payment_sessions p ON p.id = s.payment_session_id
          WHERE s.tenant_id = ${tenantId}
            AND p.status = 'succeeded'
            AND p.updated_at >= ${start}
            AND p.updated_at < ${endExclusive}
          GROUP BY (p.updated_at AT TIME ZONE 'Africa/Addis_Ababa')::date, s.currency
          UNION ALL
          SELECT TO_CHAR((c.collected_at AT TIME ZONE 'Africa/Addis_Ababa')::date, 'YYYY-MM-DD') AS date,
                 c.currency,
                 SUM(c.collected_amount_minor) AS total
          FROM order_payment_collections c
          WHERE c.tenant_id = ${tenantId}
            AND c.status = 'recorded'
            AND c.collected_at >= ${start}
            AND c.collected_at < ${endExclusive}
            AND NOT EXISTS (
              SELECT 1
              FROM payment_session_splits s2
              JOIN payment_sessions p2 ON p2.id = s2.payment_session_id
              WHERE s2.order_id = c.order_id
                AND p2.status = 'succeeded'
            )
          GROUP BY (c.collected_at AT TIME ZONE 'Africa/Addis_Ababa')::date, c.currency
        ) settled
        GROUP BY date, currency
        ORDER BY date ASC, currency ASC
      `,
      this.prisma.db.$queryRaw<Array<{ date: string; count: bigint }>>`
        SELECT TO_CHAR(o.created_at::date, 'YYYY-MM-DD') AS date,
               COUNT(*) AS count
        FROM orders o
        WHERE o.tenant_id = ${tenantId}
          AND o.created_at >= ${start}
          AND o.created_at < ${endExclusive}
        GROUP BY o.created_at::date
        ORDER BY o.created_at::date ASC
      `,
      this.prisma.db.$queryRaw<Array<{ date: string; status: string; count: bigint }>>`
        SELECT TO_CHAR(p.updated_at::date, 'YYYY-MM-DD') AS date,
               p.status,
               COUNT(DISTINCT p.id) AS count
        FROM payment_sessions p
        JOIN payment_session_splits s ON s.payment_session_id = p.id
        WHERE s.tenant_id = ${tenantId}
          AND p.updated_at >= ${start}
          AND p.updated_at < ${endExclusive}
        GROUP BY p.updated_at::date, p.status
        ORDER BY p.updated_at::date ASC, p.status ASC
      `,
    ]);

    const revenueByDateAndCurrency = new Map<string, bigint>();
    const currencies = new Set<string>();
    for (const row of revenueRows) {
      currencies.add(row.currency);
      revenueByDateAndCurrency.set(`${row.date}:${row.currency}`, BigInt(row.total));
    }
    const revenueDaily = dates.flatMap((date) =>
      [...currencies].sort().map((currency) => ({
        date,
        currency,
        amountMinor: (revenueByDateAndCurrency.get(`${date}:${currency}`) ?? BigInt(0)).toString(),
      })),
    );

    const orderCounts = new Map(orderRows.map((row) => [row.date, Number(row.count)]));
    const ordersDaily = dates.map((date) => ({ date, count: orderCounts.get(date) ?? 0 }));

    const paymentCounts = new Map<string, { succeededCount: number; failedCount: number }>();
    for (const row of paymentOutcomeRows) {
      const current = paymentCounts.get(row.date) ?? { succeededCount: 0, failedCount: 0 };
      if (row.status === 'succeeded') current.succeededCount += Number(row.count);
      if (row.status === 'failed' || row.status === 'expired') {
        current.failedCount += Number(row.count);
      }
      paymentCounts.set(row.date, current);
    }
    const paymentOutcomesDaily = dates.map((date) => ({
      date,
      ...(paymentCounts.get(date) ?? { succeededCount: 0, failedCount: 0 }),
    }));

    return TenantDashboardTrendsResponseSchema.parse({
      generatedAt: now.toISOString(),
      window: parsed.data.window,
      bucketTimezone: 'UTC',
      startDate: dates[0],
      endDate: dates.at(-1),
      revenueDaily,
      ordersDaily,
      paymentOutcomesDaily,
    });
  }
}
