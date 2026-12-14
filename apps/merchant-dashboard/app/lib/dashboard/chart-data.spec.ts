import { describe, expect, it } from 'vitest';

import type { TenantDashboardTrendsResponse } from '@spareparts/contracts/tenant';

import {
  minorToDecimal,
  paymentTrendRows,
  revenueTrendsByCurrency,
  statusDistributionRows,
  statusLabel,
} from './chart-data';

function trends(revenueDaily: TenantDashboardTrendsResponse['revenueDaily']) {
  return {
    generatedAt: '2026-12-08T10:00:00.000Z',
    window: '7d',
    bucketTimezone: 'UTC',
    startDate: '2026-12-02',
    endDate: '2026-12-08',
    revenueDaily,
    ordersDaily: [],
    paymentOutcomesDaily: [],
  } satisfies TenantDashboardTrendsResponse;
}

describe('merchant dashboard chart data', () => {
  it('converts minor units exactly for display evidence', () => {
    expect(minorToDecimal('12500')).toBe('125.00');
    expect(minorToDecimal('5')).toBe('0.05');
    expect(minorToDecimal('0')).toBe('0.00');
  });

  it('keeps revenue currencies separated and preserves exact minor units', () => {
    const series = revenueTrendsByCurrency(
      trends([
        { date: '2026-12-02', currency: 'USD', amountMinor: '1000' },
        { date: '2026-12-02', currency: 'ETB', amountMinor: '12500' },
        { date: '2026-12-03', currency: 'ETB', amountMinor: '0' },
        { date: '2026-12-03', currency: 'USD', amountMinor: '0' },
      ]),
    );

    expect(series.map((entry) => entry.currency)).toEqual(['ETB', 'USD']);
    expect(series[0]?.points[0]).toEqual({
      date: '2026-12-02',
      currency: 'ETB',
      amount: 125,
      amountMinor: '12500',
    });
  });

  it('sorts status distributions by count and formats labels without hiding raw status', () => {
    expect(statusLabel('awaiting_pickup')).toBe('Awaiting Pickup');
    expect(statusDistributionRows({ pending: 1, awaiting_pickup: 3, cancelled: 2 })).toEqual([
      { status: 'awaiting_pickup', label: 'Awaiting Pickup', count: 3 },
      { status: 'cancelled', label: 'Cancelled', count: 2 },
      { status: 'pending', label: 'Pending', count: 1 },
    ]);
  });

  it('derives payment totals without changing succeeded or failed counts', () => {
    expect(paymentTrendRows([{ date: '2026-12-08', succeededCount: 3, failedCount: 2 }])).toEqual([
      { date: '2026-12-08', succeededCount: 3, failedCount: 2, totalCount: 5 },
    ]);
  });
});
