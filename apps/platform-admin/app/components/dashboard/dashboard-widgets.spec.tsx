// @vitest-environment jsdom

import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  platformHealthSummaryQueryOptions,
  searchHealthSummaryQueryOptions,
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
    root.render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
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

  it('renders explicit backend-capability empty states for tenant and payment aggregates', async () => {
    const tenantContainer = await renderWithClient(<TenantStatusWidget />);
    const paymentsContainer = await renderWithClient(<PaymentsReliabilityWidget />);
    await act(async () => {
      await vi.waitFor(() => {
        expect(tenantContainer.textContent).toContain('Backend capability unavailable');
        expect(paymentsContainer.textContent).toContain('Backend capability unavailable');
      });
    });

    expect(tenantContainer.textContent).toContain('Backend capability unavailable');
    expect(tenantContainer.textContent).toContain('Tenant lifecycle status');
    expect(paymentsContainer.textContent).toContain('Backend capability unavailable');
    expect(paymentsContainer.textContent).toContain('Privacy-safe aggregated payment reliability');
  });

  it('derives current degraded-dependency incidents only from verified signals', async () => {
    const client = createAdminQueryClient();
    client.setQueryData(platformHealthSummaryQueryOptions().queryKey, {
      ok: false,
      dependencies: { postgres: 'unavailable', redis: 'ok' },
    });
    client.setQueryData(searchHealthSummaryQueryOptions().queryKey, {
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
      indexes: [],
      warnings: [],
    });

    const container = await renderWithClient(<DashboardRoute />, client);

    expect(container.textContent).toContain('Dashboard');
    expect(container.textContent).toContain('Operational posture');
    expect(container.textContent).toContain('Platform oversight');
    expect(container.textContent).toContain('Platform health');
    expect(container.textContent).toContain('Tenant status');
    expect(container.textContent).toContain('Payments reliability');
    expect(container.textContent).toContain('No search indexes reported');
    expect(container.textContent).toContain('read-only and platform-scoped');
    expect(container.textContent).not.toContain('Suspend tenant');
    expect(container.textContent).not.toContain('Flag for review');
  });
});
