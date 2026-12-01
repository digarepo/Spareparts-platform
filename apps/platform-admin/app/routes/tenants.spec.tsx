// @vitest-environment jsdom

import { formatDateTime } from '../lib/format';

import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAdminQueryClient } from '../lib/query/query-client';
import TenantsRoute, { clientLoader } from './tenants';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const tenantPayload = {
  tenants: [
    {
      id: 'tenant_1',
      name: 'Acme Parts',
      status: 'active',
      createdAt: '2026-11-20T10:20:30.000Z',
    },
  ],
  pagination: { page: 2, pageSize: 20, total: 21, totalPages: 2 },
};

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => root.unmount());
  }
  document.body.innerHTML = '';
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

function findTenantRow(container: HTMLElement) {
  return Array.from(container.querySelectorAll('tbody tr')).find((row) =>
    row.textContent?.includes('Open tenant detail for Acme Parts'),
  );
}

async function renderRoute(initialEntry: string) {
  window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
  const fetchMock = vi.fn().mockImplementation(
    async () =>
      new Response(JSON.stringify(tenantPayload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  );
  vi.stubGlobal('fetch', fetchMock);

  const client = createAdminQueryClient();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);

  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route element={<TenantsRoute />} path="/tenants" />
            <Route element={<div>tenant detail sentinel</div>} path="/tenants/:tenantId" />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

  return { container, fetchMock };
}

describe('TenantsRoute', () => {
  it('loads the URL-filtered read-only tenant list through the platform API contract', async () => {
    const { container, fetchMock } = await renderRoute(
      '/tenants?q=brake&status=active&created_from=2026-11-01&created_to=2026-11-28&page=2&page_size=20',
    );

    expect(container.textContent).toContain('Tenants');
    expect(container.textContent).toContain('Read-only');
    expect(container.textContent).toContain('Acme Parts');
    expect(container.textContent).toContain('tenant_1');
    expect(container.textContent).toContain('Active');
    expect(container.textContent).toContain(formatDateTime('2026-11-20T10:20:30Z'));
    expect(container.textContent).not.toContain('Open actions for this row');

    expect(fetchMock).toHaveBeenCalled();
    const [input, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const url = new URL(input, 'http://localhost:3003');
    expect(url.pathname).toBe('/api/admin/tenants');
    expect(url.searchParams.get('q')).toBe('brake');
    expect(url.searchParams.get('status')).toBe('active');
    expect(url.searchParams.get('created_from')).toBe('2026-11-01');
    expect(url.searchParams.get('created_to')).toBe('2026-11-28');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('page_size')).toBe('20');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer test-platform-token',
    );
  });

  it('prefetches the URL-owned tenant query without returning privileged loader data', async () => {
    window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(JSON.stringify(tenantPayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await clientLoader({
      request: new Request(
        'http://localhost/tenants?q=prefetch-probe&status=active&page=2&page_size=20',
      ),
    } as Parameters<typeof clientLoader>[0]);

    expect(result).toBeNull();
    expect(fetchMock).toHaveBeenCalled();
    const [input] = fetchMock.mock.calls[0] as [string];
    const url = new URL(input, 'http://localhost:3003');
    expect(url.pathname).toBe('/api/admin/tenants');
    expect(url.searchParams.get('q')).toBe('prefetch-probe');
    expect(url.searchParams.get('status')).toBe('active');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('page_size')).toBe('20');
  });

  it('navigates to tenant detail when a table row is activated by pointer', async () => {
    const { container } = await renderRoute('/tenants');
    const row = findTenantRow(container);
    expect(row).not.toBeNull();

    await act(async () => {
      row?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain('tenant detail sentinel');
  });

  it('navigates to tenant detail when a table row is activated by keyboard', async () => {
    const { container } = await renderRoute('/tenants');
    const row = findTenantRow(container);
    expect(row).not.toBeNull();

    await act(async () => {
      row?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(container.textContent).toContain('tenant detail sentinel');
  });
});
