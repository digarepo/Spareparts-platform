// @vitest-environment jsdom

import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  TenantDashboardResponse,
  TenantDashboardTrendsResponse,
} from '@spareparts/contracts/tenant';

import {
  merchantDashboardTrendsQueryOptions,
  type MerchantDashboardResponse,
} from '../../lib/dashboard';
import { createMerchantQueryClient } from '../../lib/query/query-client';
import { MerchantDashboardVisualizations } from './dashboard-visualizations';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

const roots: Root[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => root.unmount());
  }
  document.body.innerHTML = '';
});

const dashboard: TenantDashboardResponse = {
  generatedAt: '2026-12-08T10:00:00.000Z',
  activation: {
    complianceProfileComplete: true,
    activeComplianceDocumentCount: 1,
    productCount: 2,
    publishedProductCount: 1,
    setupComplete: true,
  },
  orders: {
    openCount: 4,
    toConfirmCount: 2,
    inTransitCount: 1,
    deliveredLast7dCount: 3,
    totalCount: 8,
    byStatus: { pending: 2, confirmed: 2, completed: 3, cancelled: 1 },
  },
  revenue: {
    today: [{ currency: 'ETB', amountMinor: '12500' }],
    last7d: [{ currency: 'ETB', amountMinor: '90000' }],
  },
  inventory: {
    lowStockCount: 1,
    outOfStockCount: 0,
    lowStockItems: [],
  },
  fulfillment: {
    awaitingProcessingCount: 2,
    inProgressCount: 1,
    byStatus: { created: 2, packed: 1, delivered: 3 },
  },
  payments: {
    succeededLast7dCount: 8,
    failedLast7dCount: 2,
    successRateLast7d: 0.8,
  },
};

const trendDates = Array.from({ length: 30 }, (_, index) => {
  const date = new Date(Date.UTC(2026, 10, 9 + index));
  return date.toISOString().slice(0, 10);
});

const trends: TenantDashboardTrendsResponse = {
  generatedAt: '2026-12-08T10:00:00.000Z',
  window: '30d',
  bucketTimezone: 'UTC',
  startDate: trendDates[0] ?? '2026-11-09',
  endDate: trendDates[29] ?? '2026-12-08',
  revenueDaily: trendDates.flatMap((date) => [
    { date, currency: 'ETB', amountMinor: date.endsWith('08') ? '12500' : '0' },
    { date, currency: 'USD', amountMinor: date.endsWith('07') ? '1000' : '0' },
  ]),
  ordersDaily: trendDates.map((date) => ({ date, count: date.endsWith('08') ? 3 : 0 })),
  paymentOutcomesDaily: trendDates.map((date) => ({
    date,
    succeededCount: date.endsWith('08') ? 4 : 0,
    failedCount: date.endsWith('08') ? 1 : 0,
  })),
};

async function renderVisualizations(data: MerchantDashboardResponse = dashboard) {
  const client = createMerchantQueryClient();
  client.setQueryData(merchantDashboardTrendsQueryOptions('30d').queryKey, trends);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <MerchantDashboardVisualizations data={data} />
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  await act(async () => undefined);
  return container;
}

describe('MerchantDashboardVisualizations', () => {
  it('renders currency-separated trend analytics and operational distributions', async () => {
    const container = await renderVisualizations();

    expect(container.textContent).toContain('Business analytics');
    expect(container.textContent).toContain('7 days');
    expect(container.textContent).toContain('30 days');
    expect(container.textContent).toContain('90 days');
    expect(container.textContent).toContain('Revenue trend');
    expect(container.textContent).toContain('ETB daily revenue');
    expect(container.textContent).toContain('USD daily revenue');
    expect(container.textContent).toContain('ETB 125.00');
    expect(container.textContent).toContain('USD 10.00');
    expect(container.textContent).toContain('Orders trend');
    expect(container.textContent).toContain('Payment outcome trend');
    expect(container.textContent).toContain('Order status distribution');
    expect(container.textContent).toContain('Fulfillment status distribution');
    expect(container.textContent).toContain('Confirmed:');
    expect(container.textContent).toContain('Packed:');
  });

  it('renders exact payment outcome counts with the server-provided success rate', async () => {
    const container = await renderVisualizations();

    expect(container.textContent).toContain('80%');
    expect(container.textContent).toContain('Succeeded');
    expect(container.textContent).toContain('Failed or expired');
    expect(container.textContent).toContain('8');
    expect(container.textContent).toContain('2');
  });
});
