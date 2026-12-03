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
  /** Orders needing merchant action: pending + confirmed + processing. */
  openCount: z.number().int().nonnegative(),
  /** Shipped orders not yet delivered. */
  inTransitCount: z.number().int().nonnegative(),
  /** Orders delivered in the last 7 days. */
  deliveredLast7dCount: z.number().int().nonnegative(),
  /** All orders ever placed with the tenant. */
  totalCount: z.number().int().nonnegative(),
  /** Exact count per raw order status, for transparent drill-down. */
  byStatus: z.record(z.string(), z.number().int().nonnegative()),
});

/** Revenue totals in minor units grouped by currency. */
export const TenantDashboardRevenueSchema = z.object({
  /** Per-currency totals for calendar today in the tenant's timezone context. */
  today: z.array(
    z.object({
      currency: z.string().length(3),
      amountMinor: z.string(),
    }),
  ),
  /** Per-currency totals for the last 7 days including today. */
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
