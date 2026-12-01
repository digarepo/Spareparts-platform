// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdminQueryClient } from '../lib/query/query-client';
import { PlatformAuthContext } from '../lib/auth/platform-auth-context';
import SystemHealthRoute from './system-health';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];

const healthy = {
  checkedAt: '2026-11-30T12:00:00.000Z',
  overall: 'ok',
  dependencies: [
    { id: 'api', label: 'API', status: 'ok', detail: 'Responding' },
    { id: 'postgres', label: 'Database', status: 'ok', detail: 'Reachable' },
    { id: 'redis', label: 'Redis', status: 'ok', detail: 'Reachable' },
    { id: 'search', label: 'Search (Elasticsearch)', status: 'ok', detail: 'Reachable' },
    { id: 'payments', label: 'Payments provider', status: 'unknown', detail: 'No events' },
  ],
};

const degraded = {
  ...healthy,
  overall: 'degraded',
  dependencies: healthy.dependencies.map((d) =>
    d.id === 'search'
      ? { ...d, status: 'unavailable', detail: 'Not reachable' }
      : d.id === 'payments'
        ? { ...d, status: 'degraded', detail: '2 of 6 recent provider events failed' }
        : d,
  ),
};

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  document.body.innerHTML = '';
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function settleQueries(client: ReturnType<typeof createAdminQueryClient>) {
  let idle = 0;
  for (let attempt = 0; attempt < 100 && idle < 3; attempt++) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
    idle = client.isFetching() === 0 ? idle + 1 : 0;
  }
  expect(client.isFetching()).toBe(0);
}

async function render(
  permissions: string[],
  options: { body?: unknown; status?: number } = {},
) {
  window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
  const fetchMock = vi.fn().mockImplementation(
    async () =>
      new Response(JSON.stringify(options.body ?? healthy), {
        status: options.status ?? 200,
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
        <PlatformAuthContext.Provider
          value={{
            state: {
              status: 'authenticated',
              user: {
                accountId: 'staff',
                identityId: 'staff',
                scope: 'platform',
                roles: [],
                permissions,
              },
            },
            refreshAuth: async () => {},
            clearLocalSession: () => {},
          }}
        >
          <MemoryRouter initialEntries={['/system/health']}>
            <SystemHealthRoute />
          </MemoryRouter>
        </PlatformAuthContext.Provider>
      </QueryClientProvider>,
    );
  });
  await settleQueries(client);
  return { container, fetchMock };
}

describe('SystemHealthRoute', () => {
  it('renders every dependency with an explicit status', async () => {
    const { container } = await render(['view:system-health']);
    expect(container.textContent).toContain('System health');
    for (const label of ['API', 'Database', 'Redis', 'Elasticsearch', 'Payments provider']) {
      expect(container.textContent).toContain(label);
    }
    expect(container.textContent).toContain('Operational');
    expect(container.textContent).toContain('Unknown');
    expect(container.textContent).toContain('Last checked');
  });

  it('shows degraded and unavailable dependencies explicitly', async () => {
    const { container } = await render(['view:system-health'], { body: degraded });
    expect(container.textContent).toContain('Degraded');
    expect(container.textContent).toContain('Unavailable');
    expect(container.textContent).toContain('2 of 6 recent provider events failed');
  });

  it('does not fetch without the permission', async () => {
    const { fetchMock } = await render([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('renders an explicit error state on failure', async () => {
    const { container } = await render(['view:system-health'], {
      body: { message: 'Forbidden', statusCode: 403 },
      status: 403,
    });
    expect(container.textContent).toContain('Access not permitted');
    expect(container.textContent).not.toContain('Operational');
  });
});
