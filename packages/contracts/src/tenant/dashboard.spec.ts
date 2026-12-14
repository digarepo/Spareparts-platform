import { describe, expect, it } from 'vitest';

import { TenantDashboardTrendsQuerySchema, TenantDashboardTrendsResponseSchema } from './dashboard';

describe('tenant dashboard trend contracts', () => {
  it('defaults the trend window to thirty days', () => {
    expect(TenantDashboardTrendsQuerySchema.parse({})).toEqual({ window: '30d' });
  });

  it('accepts only bounded trend windows', () => {
    expect(TenantDashboardTrendsQuerySchema.parse({ window: '7d' })).toEqual({ window: '7d' });
    expect(TenantDashboardTrendsQuerySchema.safeParse({ window: '1y' }).success).toBe(false);
    expect(TenantDashboardTrendsQuerySchema.safeParse({ window: '30d', extra: true }).success).toBe(
      false,
    );
  });

  it('validates explicit continuous UTC trend series', () => {
    expect(
      TenantDashboardTrendsResponseSchema.safeParse({
        generatedAt: '2026-12-08T10:00:00.000Z',
        window: '7d',
        bucketTimezone: 'UTC',
        startDate: '2026-12-02',
        endDate: '2026-12-08',
        revenueDaily: [
          { date: '2026-12-02', currency: 'ETB', amountMinor: '12500' },
          { date: '2026-12-03', currency: 'ETB', amountMinor: '0' },
        ],
        ordersDaily: [
          { date: '2026-12-02', count: 2 },
          { date: '2026-12-03', count: 0 },
        ],
        paymentOutcomesDaily: [
          { date: '2026-12-02', succeededCount: 2, failedCount: 1 },
          { date: '2026-12-03', succeededCount: 0, failedCount: 0 },
        ],
      }).success,
    ).toBe(true);
  });

  it('rejects malformed dates, negative counts, and unbounded series', () => {
    const base = {
      generatedAt: '2026-12-08T10:00:00.000Z',
      window: '7d',
      bucketTimezone: 'UTC',
      startDate: '2026-12-02',
      endDate: '2026-12-08',
      revenueDaily: [],
      ordersDaily: [],
      paymentOutcomesDaily: [],
    };

    expect(
      TenantDashboardTrendsResponseSchema.safeParse({ ...base, startDate: '08/12/2026' }).success,
    ).toBe(false);
    expect(
      TenantDashboardTrendsResponseSchema.safeParse({
        ...base,
        ordersDaily: [{ date: '2026-12-02', count: -1 }],
      }).success,
    ).toBe(false);
    expect(
      TenantDashboardTrendsResponseSchema.safeParse({
        ...base,
        ordersDaily: Array.from({ length: 91 }, (_, index) => ({
          date: '2026-12-02',
          count: index,
        })),
      }).success,
    ).toBe(false);
  });
});
