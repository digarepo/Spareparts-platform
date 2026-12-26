import { z } from 'zod';

/**
 * Tenant dashboard aggregation contracts.
 *
 * @remarks
 * One server-computed snapshot answering "how is my business doing right now"
 * for exactly one tenant. Industry alignment (Amazon Seller Central, Shopify,
 * Flipkart): attention-needed counts lead, business pulse metrics follow, and
 * every figure carries explicit period framing. Counts are exact at read time;
 * monetary totals are minor units grouped by currency because a tenant may
 * sell in more than one currency over time.
 */

/** Orders grouped for action-first display. `byStatus` exposes exact counts per raw status. */
export const TenantDashboardOrdersSchema = z.object({
  /** Orders needing merchant action: pending + confirmed + in_progress. */
  openCount: z.number().int().nonnegative(),
  /** Pending orders waiting for the merchant's accept decision. */
  toConfirmCount: z.number().int().nonnegative(),
  /** Shipped orders not yet completed. */
  inTransitCount: z.number().int().nonnegative(),
  /** Orders completed in the last 7 days. */
  deliveredLast7dCount: z.number().int().nonnegative(),
  /** All orders ever placed with the tenant. */
  totalCount: z.number().int().nonnegative(),
  /** Exact count per raw order status, for transparent drill-down. */
  byStatus: z.record(z.string(), z.number().int().nonnegative()),
});

/**
 * Settled-sales totals in minor units grouped by currency. Sales evidence is
 * the union of successful online payment settlements and merchant-recorded
 * cash-on-delivery collections, without double counting.
 */
export const TenantDashboardRevenueSchema = z.object({
  /** Per-currency totals for the current Africa/Addis_Ababa business day. */
  today: z.array(
    z.object({
      currency: z.string().length(3),
      amountMinor: z.string(),
    }),
  ),
  /** Per-currency totals for the last 7 business days including today. */
  last7d: z.array(
    z.object({
      currency: z.string().length(3),
      amountMinor: z.string(),
    }),
  ),
});

/** Inventory attention items. */
export const TenantDashboardInventorySchema = z.object({
  /** Sellable items whose available quantity is at or below their low-stock threshold. */
  lowStockCount: z.number().int().nonnegative(),
  /** Sellable items with zero available quantity. */
  outOfStockCount: z.number().int().nonnegative(),
  /** Up to five most urgent low-stock items for direct action. */
  lowStockItems: z.array(
    z.object({
      catalogVariantId: z.string().min(1),
      availableQuantity: z.number().int(),
      lowStockThreshold: z.number().int().nullable(),
    }),
  ),
});

/** Fulfillment pipeline counts. */
export const TenantDashboardFulfillmentSchema = z.object({
  /** Fulfillments created but not yet picked/packed. */
  awaitingProcessingCount: z.number().int().nonnegative(),
  /** Fulfillments in progress: picked or packed. */
  inProgressCount: z.number().int().nonnegative(),
  /** Exact count per raw fulfillment status. */
  byStatus: z.record(z.string(), z.number().int().nonnegative()),
});

/** Payment outcomes over the last 7 days. */
export const TenantDashboardPaymentsSchema = z.object({
  succeededLast7dCount: z.number().int().nonnegative(),
  failedLast7dCount: z.number().int().nonnegative(),
  /** Success share 0..1, or null when no payment attempts exist in the window. */
  successRateLast7d: z.number().min(0).max(1).nullable(),
});

/**
 * Storefront activation setup state derived from real tenant records.
 *
 * @remarks This is merchant onboarding guidance only. It does not replace
 * platform licensing verification, tenant lifecycle governance, catalog
 * publication validation, or release availability controls.
 */
export const TenantDashboardActivationSchema = z.object({
  /** All tenant-owned Ethiopian legal identity and license fields are populated. */
  complianceProfileComplete: z.boolean(),
  /** Active, non-deleted licensing evidence documents. */
  activeComplianceDocumentCount: z.number().int().nonnegative(),
  /** All products ever created by the tenant, including drafts and inactive products. */
  productCount: z.number().int().nonnegative(),
  /** Products currently published to the storefront. */
  publishedProductCount: z.number().int().nonnegative(),
  /** True when every activation checklist step is complete. */
  setupComplete: z.boolean(),
});
export type TenantDashboardActivation = z.infer<typeof TenantDashboardActivationSchema>;

/** Full tenant dashboard snapshot. */
export const TenantDashboardResponseSchema = z.object({
  generatedAt: z.iso.datetime(),
  activation: TenantDashboardActivationSchema,
  orders: TenantDashboardOrdersSchema,
  revenue: TenantDashboardRevenueSchema,
  inventory: TenantDashboardInventorySchema,
  fulfillment: TenantDashboardFulfillmentSchema,
  payments: TenantDashboardPaymentsSchema,
});
export type TenantDashboardResponse = z.infer<typeof TenantDashboardResponseSchema>;

/** Bounded trend windows supported by the tenant dashboard aggregation boundary. */
export const TenantDashboardTrendsWindowSchema = z.enum(['7d', '30d', '90d']);
export type TenantDashboardTrendsWindow = z.infer<typeof TenantDashboardTrendsWindowSchema>;

/** Query-string contract for tenant dashboard trend aggregation. */
export const TenantDashboardTrendsQuerySchema = z
  .object({ window: TenantDashboardTrendsWindowSchema.default('30d') })
  .strict();
export type TenantDashboardTrendsQuery = z.infer<typeof TenantDashboardTrendsQuerySchema>;

const utcCalendarDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** One successful-sales total for one UTC calendar date and one currency. */
export const TenantDashboardRevenueTrendPointSchema = z.object({
  date: utcCalendarDateSchema,
  currency: z.string().length(3),
  amountMinor: z.string().regex(/^\d+$/),
});
export type TenantDashboardRevenueTrendPoint = z.infer<
  typeof TenantDashboardRevenueTrendPointSchema
>;

/** One daily order-count point. Zero counts are explicit so charts do not invent missing days. */
export const TenantDashboardOrderTrendPointSchema = z.object({
  date: utcCalendarDateSchema,
  count: z.number().int().nonnegative().safe(),
});
export type TenantDashboardOrderTrendPoint = z.infer<typeof TenantDashboardOrderTrendPointSchema>;

/** One daily payment-outcome point. Zero counts are explicit so charts do not invent missing days. */
export const TenantDashboardPaymentTrendPointSchema = z.object({
  date: utcCalendarDateSchema,
  succeededCount: z.number().int().nonnegative().safe(),
  failedCount: z.number().int().nonnegative().safe(),
});
export type TenantDashboardPaymentTrendPoint = z.infer<
  typeof TenantDashboardPaymentTrendPointSchema
>;

/**
 * Server-computed tenant dashboard trend series.
 *
 * @remarks Dates are UTC calendar dates because tenant-local reporting timezones
 * are not yet part of tenant settings. The explicit timezone field prevents the
 * client from presenting the buckets as tenant-local time by accident.
 */
export const TenantDashboardTrendsResponseSchema = z.object({
  generatedAt: z.iso.datetime(),
  window: TenantDashboardTrendsWindowSchema,
  bucketTimezone: z.literal('UTC'),
  startDate: utcCalendarDateSchema,
  endDate: utcCalendarDateSchema,
  revenueDaily: z.array(TenantDashboardRevenueTrendPointSchema).max(1_800),
  ordersDaily: z.array(TenantDashboardOrderTrendPointSchema).max(90),
  paymentOutcomesDaily: z.array(TenantDashboardPaymentTrendPointSchema).max(90),
});
export type TenantDashboardTrendsResponse = z.infer<typeof TenantDashboardTrendsResponseSchema>;
