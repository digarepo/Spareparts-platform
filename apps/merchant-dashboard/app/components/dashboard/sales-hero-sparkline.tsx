/**
 * Restrained daily-revenue sparkline for the sales hero.
 *
 * @remarks
 * - **Authority:** the validated 7-day `/tenant/dashboard/trends` response,
 *   shared with the analytics section through the same query key. Points are
 *   plotted only from real daily revenue; nothing is interpolated or
 *   fabricated.
 * - **States:** a quiet placeholder while loading, an intentional zero-data
 *   message when the server reports no completed sales, and nothing extra on
 *   error (the hero already communicates refresh failure).
 */

import type { TenantDashboardTrendsWindow } from '@spareparts/contracts/tenant';

import { revenueTrendsByCurrency, useMerchantDashboardTrendsQuery } from '../../lib/dashboard';

const WINDOW: TenantDashboardTrendsWindow = '7d';

export function SalesHeroSparkline({ currency }: { currency?: string }) {
  const trendsQuery = useMerchantDashboardTrendsQuery(WINDOW);

  if (trendsQuery.isPending && !trendsQuery.data) {
    return <div aria-hidden="true" className="mt-3 h-8 animate-pulse rounded bg-white/10" />;
  }

  if (!trendsQuery.data) return null;

  const series = revenueTrendsByCurrency(trendsQuery.data);
  const entry =
    (currency ? series.find((s) => s.currency === currency) : undefined) ?? series[0];

  if (!entry || entry.points.length === 0) {
    return (
      <p className="mt-3 text-xs text-[oklch(0.97_0.004_248)]/70">
        No completed sales in the last 7 days.
      </p>
    );
  }

  const width = 100;
  const height = 32;
  const pad = 2;
  const max = Math.max(...entry.points.map((p) => p.amount), 1);
  const step = entry.points.length > 1 ? (width - pad * 2) / (entry.points.length - 1) : 0;
  const coordinates = entry.points.map((p, i) => {
    const x = pad + i * step;
    const y = height - pad - (p.amount / max) * (height - pad * 2);
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });
  const last = entry.points[entry.points.length - 1]!;

  return (
    <div className="mt-3" role="img" aria-label={`Daily revenue for the last 7 days in ${entry.currency}`}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="h-8 w-full"
        aria-hidden="true"
      >
        {entry.points.length > 1 ? (
          <polyline
            points={coordinates.join(' ')}
            fill="none"
            stroke="oklch(0.97 0.004 248)"
            strokeOpacity={0.85}
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ) : null}
        <circle
          cx={entry.points.length > 1 ? width - pad : width / 2}
          cy={height - pad - (last.amount / max) * (height - pad * 2)}
          r={2}
          fill="oklch(0.97 0.004 248)"
        />
      </svg>
      <p className="mt-1 text-xs text-[oklch(0.97_0.004_248)]/70">Daily revenue, last 7 days</p>
    </div>
  );
}
