// @vitest-environment jsdom

import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  paymentsReliabilityQueryOptions,
  platformHealthSummaryQueryOptions,
  searchHealthSummaryQueryOptions,
  tenantStatusCountsQueryOptions,
} from '../../lib/dashboard';
import { createAdminQueryClient } from '../../lib/query/query-client';
import DashboardRoute from '../../routes/dashboard';
import {
  IncidentsWidget,
  PaymentsReliabilityWidget,
  PlatformHealthWidget,
  SearchHealthWidget,
  TenantStatusWidget,
} from './dashboard-widgets';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

const tenantMetrics = {
  generatedAt: '2026-12-08T10:00:00.000Z',
  bucketTimezone: 'UTC' as const,
  total: 5,
  byStatus: [
    { status: 'active' as const, count: 3 },
    { status: 'pending' as const, count: 2 },
  ],
  createdLast30d: Array.from({ length: 30 }, (_, index) => ({
    date: `2026-11-${String(index + 1).padStart(2, '0')}`,
    count: index === 28 ? 2 : 0,
  })),
};

const paymentMetrics = {
  generatedAt: '2026-12-08T10:00:00.000Z',
  window: '7d' as const,
  payments: {
    total: 7,
    byStatus: [
      { status: 'succeeded' as const, count: 4 },
      { status: 'failed' as const, count: 2 },
      { status: 'processing' as const, count: 1 },
    ],
    byProvider: [
      { provider: 'chapa', count: 5 },
      { provider: 'stripe', count: 2 },
    ],
  },
  succeededByCurrency: [{ currency: 'ETB' as const, count: 4, amount: '1250.00' }],
  providerEvents: {
    total: 9,
    byProcessingStatus: [
      { status: 'processed' as const, count: 8 },
      { status: 'failed' as const, count: 1 },
    ],
  },
};

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => root.unmount());
  }
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

async function renderWithClient(ui: React.ReactElement, client = createAdminQueryClient()) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      <MemoryRouter>
        <QueryClientProvider client={client}>{ui}</QueryClientProvider>
      </MemoryRouter>,
    );
  });
  await act(async () => undefined);
  return container;
}

describe('platform dashboard widgets', () => {
  it('renders verified platform dependency states', async () => {
    const client = createAdminQueryClient();
    client.setQueryData(platformHealthSummaryQueryOptions().queryKey, {
      ok: false,
      dependencies: { postgres: 'unavailable', redis: 'ok' },
    });

    const container = await renderWithClient(<PlatformHealthWidget />, client);

    expect(container.textContent).toContain('Platform health');
    expect(container.textContent).toContain('Degraded');
    expect(container.textContent).toContain('PostgreSQL');
    expect(container.textContent).toContain('Unavailable');
    expect(container.textContent).toContain('Redis');
    expect(container.textContent).toContain('OK');
  });

  it('keeps previously verified health visible with an explicit stale warning after refresh failure', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: 'forbidden' }), {
        status: 429,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = createAdminQueryClient();
    const options = platformHealthSummaryQueryOptions();
    client.setQueryData(options.queryKey, {
      ok: true,
      dependencies: { postgres: 'ok', redis: 'ok' },
    });

    const container = await renderWithClient(<PlatformHealthWidget />, client);
    expect(container.textContent).toContain('Operational');

    await act(async () => {
      await client.refetchQueries({ queryKey: options.queryKey, type: 'active' });
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(container.textContent).toContain('Latest refresh failed');
    expect(container.textContent).toContain('Previously verified information remains visible');
    expect(container.textContent).toContain('Operational');
  });

  it('renders search health counts and warnings without inferring missing state', async () => {
    const client = createAdminQueryClient();
    client.setQueryData(searchHealthSummaryQueryOptions().queryKey, {
      provider: 'elasticsearch',
      indexes: [
        {
          id: 'idx_1',
          indexName: 'products',
          entityType: 'product',
          version: 2,
          mappingHash: 'hash',
          active: true,
          rebuildState: 'ready',
          lastRebuildAt: '2026-02-02T08:30:00.000Z',
          createdAt: '2026-02-02T08:00:00.000Z',
        },
      ],
      warnings: ['elasticsearch_unavailable'],
    });

    const container = await renderWithClient(<SearchHealthWidget />, client);

    expect(container.textContent).toContain('Search health');
    expect(container.textContent).toContain('Active');
    expect(container.textContent).toContain('1');
    expect(container.textContent).toContain('Search dependency warning');
    expect(container.textContent).toContain('elasticsearch_unavailable');
  });

  it('renders the PostgreSQL provider posture without implying a missing index', async () => {
    const client = createAdminQueryClient();
    client.setQueryData(searchHealthSummaryQueryOptions().queryKey, {
      provider: 'postgres',
      indexes: [],
      warnings: [],
    });

    const container = await renderWithClient(<SearchHealthWidget />, client);

    expect(container.textContent).toContain('PostgreSQL search provider active');
    expect(container.textContent).not.toContain('No search indexes reported');
  });

  it('renders aggregate tenant lifecycle and creation visualizations without tenant identifiers', async () => {
    const client = createAdminQueryClient();
    client.setQueryData(tenantStatusCountsQueryOptions().queryKey, tenantMetrics);

    const container = await renderWithClient(<TenantStatusWidget />, client);

    expect(container.textContent).toContain('Tenant lifecycle');
    expect(container.textContent).toContain('Total tenants');
    expect(container.textContent).toContain('5');
    expect(container.textContent).toContain('Active:');
    expect(container.textContent).toContain('Pending:');
    expect(container.textContent).toContain('Created in the last 30 days');
    expect(container.textContent).not.toContain('tenant_');
  });

  it('renders aggregate payment status, provider, event, and currency visualizations', async () => {
    const client = createAdminQueryClient();
    client.setQueryData(paymentsReliabilityQueryOptions('7d').queryKey, paymentMetrics);

    const container = await renderWithClient(<PaymentsReliabilityWidget />, client);

    expect(container.textContent).toContain('Payments reliability');
    expect(container.textContent).toContain('24 hours');
    expect(container.textContent).toContain('Payment status distribution');
    expect(container.textContent).toContain('Succeeded:');
    expect(container.textContent).toContain('Provider distribution');
    expect(container.textContent).toContain('Chapa:');
    expect(container.textContent).toContain('Provider-event processing');
    expect(container.textContent).toContain('Processed:');
    expect(container.textContent).toContain('ETB 1,250.00');
    expect(container.textContent).not.toContain('customer');
  });

  it('derives current degraded-dependency incidents only from verified signals', async () => {
    const client = createAdminQueryClient();
    client.setQueryData(platformHealthSummaryQueryOptions().queryKey, {
      ok: false,
      dependencies: { postgres: 'unavailable', redis: 'ok' },
    });
    client.setQueryData(searchHealthSummaryQueryOptions().queryKey, {
      provider: 'elasticsearch',
      indexes: [],
      warnings: ['elasticsearch_unavailable'],
    });

    const container = await renderWithClient(<IncidentsWidget />, client);

    expect(container.textContent).toContain('PostgreSQL degraded');
    expect(container.textContent).toContain('Elasticsearch degraded');
    expect(container.textContent).not.toContain('No degraded dependencies reported');
  });

  it('renders the dashboard inside the standard page composition without mutation actions', async () => {
    const client = createAdminQueryClient();
    client.setQueryData(platformHealthSummaryQueryOptions().queryKey, {
      ok: true,
      dependencies: { postgres: 'ok', redis: 'ok' },
    });
    client.setQueryData(searchHealthSummaryQueryOptions().queryKey, {
      provider: 'elasticsearch',
      indexes: [],
      warnings: [],
    });
    client.setQueryData(tenantStatusCountsQueryOptions().queryKey, tenantMetrics);
    client.setQueryData(paymentsReliabilityQueryOptions('7d').queryKey, paymentMetrics);

    const container = await renderWithClient(<DashboardRoute />, client);

    expect(container.textContent).toContain('Dashboard');
    expect(container.textContent).toContain('Operational posture');
    expect(container.textContent).toContain('Platform oversight');
    expect(container.textContent).toContain('Platform health');
    expect(container.textContent).toContain('Tenant lifecycle');
    expect(container.textContent).toContain('Payments reliability');
    expect(container.textContent).toContain('No search indexes reported');
    expect(container.textContent).toContain('read-only and platform-scoped');
    expect(container.textContent).not.toContain('Suspend tenant');
    expect(container.textContent).not.toContain('Flag for review');
  });
});
