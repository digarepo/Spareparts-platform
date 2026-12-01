// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdminQueryClient } from '../lib/query/query-client';
import { PlatformAuthContext } from '../lib/auth/platform-auth-context';
import AuditRoute from './audit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];

const EVENT_REF = 'staff:01JB00000000000000000000AA';
const eventsPage = {
  events: [
    {
      ref: EVENT_REF,
      source: 'staff',
      occurredAt: '2026-11-30T10:00:00.000Z',
      actor: 'staff-actor-1',
      action: 'suspend',
      outcome: 'succeeded',
      reason: 'Policy violation',
      correlationId: 'corr-1',
      entityType: 'staff',
      entityReference: '01JB00000000000000000000BB',
    },
  ],
  hasMore: false,
  nextCursor: null,
};

const actionsList = {
  actions: [
    { source: 'staff', action: 'suspend' },
    { source: 'auth', action: 'sign_in_failed' },
  ],
};

const savedViews = {
  views: [
    {
      id: '01JB00000000000000000000CC',
      name: 'Suspensions',
      filters: { source: 'staff', action: 'suspend' },
      createdAt: '2026-11-30T09:00:00.000Z',
      updatedAt: '2026-11-30T09:00:00.000Z',
    },
  ],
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
  options: { path?: string; eventsStatus?: number } = {},
) {
  window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
  const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    const target = String(url);
    const body = target.includes('/audit/actions')
      ? actionsList
      : target.includes('/audit/views')
        ? savedViews
        : target.includes('/audit/export')
          ? {
              exportReference: '01JB00000000000000000000DD',
              correlationId: 'corr-export',
              rowCount: 1,
              truncated: false,
              csv: 'ref,occurred_at\nx,y',
            }
          : eventsPage;
    const status = target.includes('/audit/events')
      ? (options.eventsStatus ?? 200)
      : 200;
    void init;
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  });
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
          <MemoryRouter initialEntries={[options.path ?? '/audit']}>
            <AuditRoute />
          </MemoryRouter>
        </PlatformAuthContext.Provider>
      </QueryClientProvider>,
    );
  });
  await settleQueries(client);
  return { container, fetchMock, client };
}

describe('AuditRoute', () => {
  it('renders the audit feed with stable columns and links to detail', async () => {
    const { container } = await render(['view:audit']);
    expect(container.textContent).toContain('Audit explorer');
    expect(container.textContent).toContain('suspend');
    expect(container.textContent).toContain('staff-actor-1');
    expect(container.textContent).toContain('succeeded');
    expect(
      container.querySelector(`a[href="/audit/${encodeURIComponent(EVENT_REF)}"]`),
    ).not.toBeNull();
  });

  it('does not request event data when denied and shows an honest state', async () => {
    const { container } = await render(['view:audit'], { eventsStatus: 403 });
    expect(container.textContent).toContain('Access not permitted');
    expect(container.textContent).not.toContain('staff-actor-1');
  });

  it('forwards URL filters to the API request', async () => {
    const { fetchMock } = await render(['view:audit'], {
      path: '/audit?source=staff&action=suspend&outcome=failed&actor=acct-1',
    });
    const requested = fetchMock.mock.calls.map(([url]) => String(url));
    expect(
      requested.some(
        (url) =>
          url.includes('source=staff') &&
          url.includes('action=suspend') &&
          url.includes('outcome=failed') &&
          url.includes('actor=acct-1'),
      ),
    ).toBe(true);
  });

  it('renders saved views and hides governed actions without act:audit', async () => {
    const { container } = await render(['view:audit']);
    expect(container.textContent).toContain('Suspensions');
    expect(container.textContent).not.toContain('Save view');
    expect(container.textContent).not.toContain('Export');
  });

  it('shows governed actions for act:audit actors', async () => {
    const { container } = await render(['view:audit', 'act:audit']);
    expect(container.textContent).toContain('Save view');
    expect(container.textContent).toContain('Export');
  });

  it('shows an explicit empty state when no events match', async () => {
    window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      const target = String(url);
      const body = target.includes('/audit/actions')
        ? actionsList
        : target.includes('/audit/views')
          ? { views: [] }
          : { events: [], hasMore: false, nextCursor: null };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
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
                  permissions: ['view:audit'],
                },
              },
              refreshAuth: async () => {},
              clearLocalSession: () => {},
            }}
          >
            <MemoryRouter initialEntries={['/audit']}>
              <AuditRoute />
            </MemoryRouter>
          </PlatformAuthContext.Provider>
        </QueryClientProvider>,
      );
    });
    await settleQueries(client);
    expect(container.textContent).toContain('No audit events');
  });
});
