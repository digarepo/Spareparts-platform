import type {
  TenantDashboardPaymentTrendPoint,
  TenantDashboardTrendsResponse,
} from '@spareparts/contracts/tenant';

/** Chart-ready revenue point with an approximate numeric plotting value and exact minor-unit evidence. */
export interface RevenueChartPoint {
  date: string;
  currency: string;
  amount: number;
  amountMinor: string;
}

/** One currency-separated revenue series. */
export interface RevenueChartSeries {
  currency: string;
  points: RevenueChartPoint[];
}

/**
 * Converts a minor-unit integer string into a decimal string without floating-point arithmetic.
 *
 * @param amountMinor - Integer minor units represented as a string.
 * @returns Decimal major-unit string with two fractional digits.
 */
export function minorToDecimal(amountMinor: string): string {
  const value = BigInt(amountMinor);
  const whole = value / BigInt(100);
  const fraction = value % BigInt(100);
  return `${whole}.${fraction.toString().padStart(2, '0')}`;
}

/**
 * Groups contract revenue trend points into currency-separated chart series.
 *
 * @param trends - Validated tenant dashboard trend response.
 * @returns Revenue series in stable currency order. Currencies are never summed together.
 */
export function revenueTrendsByCurrency(
  trends: TenantDashboardTrendsResponse,
): RevenueChartSeries[] {
  const currencies = [...new Set(trends.revenueDaily.map((point) => point.currency))].sort();
  return currencies.map((currency) => ({
    currency,
    points: trends.revenueDaily
      .filter((point) => point.currency === currency)
      .map((point) => ({
        date: point.date,
        currency,
        amount: Number(point.amountMinor) / 100,
        amountMinor: point.amountMinor,
      })),
  }));
}

/** Converts backend status codes into concise human-readable labels. */
export function statusLabel(status: string): string {
  return status.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** Converts exact status-count records into sorted horizontal-bar rows. */
export function statusDistributionRows(byStatus: Record<string, number>) {
  return Object.entries(byStatus)
    .map(([status, count]) => ({ status, label: statusLabel(status), count }))
    .sort((left, right) => right.count - left.count || left.status.localeCompare(right.status));
}

/** Adds a derived total to payment trend points without changing the exact daily counts. */
export function paymentTrendRows(points: readonly TenantDashboardPaymentTrendPoint[]) {
  return points.map((point) => ({
    ...point,
    totalCount: point.succeededCount + point.failedCount,
  }));
}
