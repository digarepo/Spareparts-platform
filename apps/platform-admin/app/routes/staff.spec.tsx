// @vitest-environment jsdom

import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAdminQueryClient } from '../lib/query/query-client';
import StaffRoute, { clientLoader } from './staff';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const staffPayload = {
  staff: [
    {
      id: '01M8JBT2VY64A0HG40AY1SN3NF',
      email: 'platform.admin@spareparts.local',
      roles: [{ code: 'platform_admin', name: 'Platform administrator' }],
      status: 'active',
      createdAt: '2026-11-20T10:20:30.000Z',
      lastLoginAt: '2026-11-29T10:20:30.000Z',
    },
  ],
  pagination: { page: 2, pageSize: 20, total: 21, totalPages: 2 },
  filters: {
    roles: [{ code: 'platform_admin', name: 'Platform administrator' }],
    statuses: ['active', 'suspended', 'closed'],
  },
};

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => root.unmount());
  }
  document.body.innerHTML = '';
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function renderRoute(initialEntry: string) {
  window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
  const fetchMock = vi.fn().mockImplementation(
    async () =>
      new Response(JSON.stringify(staffPayload), {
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
            <Route element={<StaffRoute />} path="/staff" />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

  return { container, fetchMock };
}

describe('StaffRoute', () => {
  it('loads the URL-filtered read-only staff list through the platform API contract', async () => {
    const { container, fetchMock } = await renderRoute(
      '/staff?q=platform.admin&role=platform_admin&status=active&page=2&page_size=20',
    );

    expect(container.textContent).toContain('Platform staff');
    expect(container.textContent).toContain('Read-only');
    expect(container.textContent).toContain('platform.admin@spareparts.local');
    expect(container.textContent).toContain('01M8JBT2VY64A0HG40AY1SN3NF');
    expect(container.textContent).toContain('Platform administrator');
    expect(container.textContent).toContain('Active');
    expect(container.textContent).toContain('29 Nov 2026, 10:20:30 UTC');
    expect(container.textContent).not.toContain('password');
    expect(container.textContent).not.toContain('token');

    expect(fetchMock).toHaveBeenCalled();
    const [input, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const url = new URL(input, 'http://localhost:3003');
    expect(url.pathname).toBe('/api/admin/staff');
    expect(url.searchParams.get('q')).toBe('platform.admin');
    expect(url.searchParams.get('role')).toBe('platform_admin');
    expect(url.searchParams.get('status')).toBe('active');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('page_size')).toBe('20');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer test-platform-token',
    );
  });

  it('prefetches the URL-owned staff query without returning privileged loader data', async () => {
    window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(JSON.stringify(staffPayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await clientLoader({
      request: new Request(
        'http://localhost/staff?q=prefetch-probe&role=platform_admin&page=2&page_size=20',
      ),
    } as Parameters<typeof clientLoader>[0]);

    expect(result).toBeNull();
    expect(fetchMock).toHaveBeenCalled();
    const [input] = fetchMock.mock.calls[0] as [string];
    const url = new URL(input, 'http://localhost:3003');
    expect(url.pathname).toBe('/api/admin/staff');
    expect(url.searchParams.get('q')).toBe('prefetch-probe');
    expect(url.searchParams.get('role')).toBe('platform_admin');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('page_size')).toBe('20');
  });
});
