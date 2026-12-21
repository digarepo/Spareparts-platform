// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdminQueryClient } from '../lib/query/query-client';
import PoliciesRoute from './policies';
import AuditDetailRoute from './audit-detail';
import SearchGovernanceRoute from './search-governance';
import { PlatformAuthContext } from '../lib/auth/platform-auth-context';
import { rebuildSearch } from '../lib/search-governance';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];
const payload = {
  policies: [
    {
      id: 'cart-lifetime',
      name: 'Cart lifetime',
      description: 'Carts expire after a fixed period.',
      scope: 'New carts only.',
      editable: false,
      changeManagement: 'deployment',
      settings: [{ key: 'lifetimeDays', label: 'Cart lifetime', value: 30, unit: 'days' }],
    },
    {
      id: 'reservation-hold',
      name: 'Default inventory hold',
      description: 'A default hold.',
      scope: 'New reservations without explicit expiry.',
      editable: false,
      changeManagement: 'deployment',
      settings: [
        { key: 'holdMinutes', label: 'Default hold duration', value: 60, unit: 'minutes' },
      ],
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

async function renderRoute(
  body: unknown = payload,
  status = 200,
  path = '/policies',
  history: unknown = { entries: [], hasMore: false, nextCursor: null },
  historyStatus = 200,
  diff: unknown = {
    policyId: 'cart-lifetime',
    from: {
      id: '01KAY8H4A00000000000000000',
      label: 'release-1',
      recordedAt: '2026-11-30T10:00:00.000Z',
    },
    to: { id: 'current', label: 'Current effective values', recordedAt: null },
    changes: [],
  },
  diffStatus = 200,
) {
  window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
  const fetchMock = vi.fn().mockImplementation(
    async (url: string) =>
      new Response(
        JSON.stringify(
          String(url).includes('/diff?') ? diff : String(url).includes('/history') ? history : body,
        ),
        {
          status: String(url).includes('/diff?')
            ? diffStatus
            : String(url).includes('/history')
              ? historyStatus
              : status,
          headers: { 'content-type': 'application/json' },
        },
      ),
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
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route element={<PoliciesRoute />} path="/policies" />
            <Route element={<AuditDetailRoute />} path="/audit/:eventId" />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await settleQueries(client);
  return { container, fetchMock, client };
}
describe('SearchGovernanceRoute', () => {
  it('does not treat a failed reindex response as successful', async () => {
    window.sessionStorage.setItem('pa.accessToken', 'test-token');
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              indexName: 'products-v3',
              version: 3,
              indexedDocuments: 0,
              sourceDocuments: 0,
              state: 'failed',
              auditReference: '01KAY8H4A00000000000000001',
              correlationId: 'test-search-action',
            }),
            { status: 201, headers: { 'content-type': 'application/json' } },
          ),
      ),
    );
    await expect(
      rebuildSearch({
        expectedIndexName: 'products',
        expectedVersion: 3,
        confirmation: 'REINDEX products v3',
        reason: 'Approved rebuild',
      }),
    ).rejects.toThrow();
  });
  const health = {
    provider: 'elasticsearch',
    indexes: [
      {
        id: '01KAY8H4A00000000000000000',
        indexName: 'products',
        entityType: 'product',
        version: 2,
        mappingHash: 'mapping',
        active: true,
        rebuildState: 'ready',
        lastRebuildAt: '2026-11-30T10:00:00.000Z',
        droppedAt: null,
        createdAt: '2026-11-30T10:00:00.000Z',
      },
    ],
    warnings: [],
    reindexTarget: {
      indexName: 'products',
      version: 3,
      physicalIndexName: 'products-v3',
      building: false,
    },
  };
  async function renderSearch(actAllowed = true, status = 200, healthOverride?: unknown) {
    window.sessionStorage.setItem('pa.accessToken', 'test-token');
    const fetchMock = vi.fn(
      async (url: string, options?: RequestInit) =>
        new Response(
          JSON.stringify(
            status !== 200
              ? { message: 'Forbidden', statusCode: status }
              : options?.method === 'POST'
                ? {
                    id: '01KAY8H4A00000000000000000',
                    scope: 'global',
                    configType: 'synonym',
                    key: 'brakes',
                    version: 1,
                    status: 'active',
                    auditReference: '01KAY8H4A00000000000000001',
                    correlationId: 'test-search-action',
                  }
                : String(url).includes('index-status')
                  ? (healthOverride ?? health)
                  : { configurations: [], hasMore: false },
          ),
          {
            status: options?.method === 'POST' && status === 200 ? 201 : status,
            headers: { 'content-type': 'application/json' },
          },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = createAdminQueryClient();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () =>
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
                  permissions: [
                    'view:search-governance',
                    ...(actAllowed ? ['act:search-governance'] : []),
                  ],
                },
              },
              refreshAuth: async () => {},
              clearLocalSession: () => {},
            }}
          >
            <MemoryRouter>
              <SearchGovernanceRoute />
            </MemoryRouter>
          </PlatformAuthContext.Provider>
        </QueryClientProvider>,
      ),
    );
    await settleQueries(client);
    return { container, client, fetchMock };
  }
  const button = (text: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('button')].find(
      (node) => node.textContent === text,
    );
  async function enter(selector: string, value: string) {
    const node = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
    const prototype =
      node instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(node, value);
      node.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  it('shows health and the explicit next rebuild target', async () => {
    const { container } = await renderSearch();
    expect(container.textContent).toContain('products-v3');
    expect(container.textContent).toContain('Ready');
    expect(container.textContent).toContain('No overrides are recorded');
  });
  it('does not expose action controls to view-only staff', async () => {
    await renderSearch(false);
    expect(button('Reindex product search')).toBeUndefined();
    expect(button('Add synonym group')).toBeUndefined();
  });
  it('fails closed when permissions are denied', async () => {
    const { container } = await renderSearch(true, 403);
    expect(container.textContent).toContain('Access not permitted');
    expect(container.textContent).not.toContain('products-v3');
    expect(button('Add synonym group')).toBeUndefined();
  });

  it('hides lifecycle controls and explains the live-read posture under the postgres provider', async () => {
    const { container } = await renderSearch(true, 200, {
      provider: 'postgres',
      indexes: [],
      warnings: [],
      reindexTarget: {
        indexName: 'products',
        version: 1,
        physicalIndexName: 'products-v1',
        building: false,
      },
    });
    expect(button('Reindex product search')).toBeUndefined();
    expect(container.textContent).toContain('PostgreSQL search provider is active');
    expect(container.textContent).not.toContain('No product indexes have been recorded');
    expect(container.textContent).not.toContain('products-v1');
    expect(container.textContent).toContain('Synonyms and relevance weights');
  });

  it('shows historical index records with the postgres explanation when both exist', async () => {
    const { container } = await renderSearch(true, 200, {
      ...health,
      provider: 'postgres',
    });
    expect(button('Reindex product search')).toBeUndefined();
    expect(container.textContent).toContain('PostgreSQL search provider is active');
    expect(container.textContent).toContain('historical entries');
    expect(container.textContent).toContain('Version 2');
  });
  it('requires exact typed confirmation before a reindex can be sent', async () => {
    const { fetchMock } = await renderSearch();
    await act(async () => button('Reindex product search')!.click());
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('products-v3');
    expect(button('Reindex search')?.disabled).toBe(true);
    await enter('[data-slot="governance-typed-confirmation"] input', 'wrong');
    expect(button('Reindex search')?.disabled).toBe(true);
    await enter('[data-slot="governance-typed-confirmation"] input', 'REINDEX products v3');
    expect(button('Reindex search')?.disabled).toBe(false);
    expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
  });
  it('validates configuration before posting and shows audit references on success', async () => {
    const { fetchMock, client } = await renderSearch();
    await act(async () => button('Add synonym group')!.click());
    await act(async () => button('Save configuration')!.click());
    expect(document.querySelector('[id$="-key"]')?.getAttribute('aria-invalid')).toBe('true');
    expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
    await enter('[id$="-key"]', 'brakes');
    await enter('textarea[id$="-terms"]', 'brake\nbraking');
    await enter('textarea[id$="-reason"]', 'Approved synonym group');
    await act(async () => button('Save configuration')!.click());
    await settleQueries(client);
    const sent = fetchMock.mock.calls.find(([, options]) => options?.method === 'POST');
    expect(JSON.parse(String(sent?.[1]?.body))).toMatchObject({
      scope: 'global',
      key: 'brakes',
      terms: ['brake', 'braking'],
      reason: 'Approved synonym group',
    });
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      'test-search-action',
    );
  });
});

describe('PoliciesRoute', () => {
  const entry = {
    id: '01KAY8H4A00000000000000000',
    correlationId: '01KAY8H4A00000000000000001',
    deploymentRef: 'release-1',
    actor: 'ci:production',
    reason: 'Approved release',
    recordedAt: '2026-11-30T10:00:00.000Z',
    snapshot: payload.policies[0],
  };
  const history = { entries: [entry], hasMore: false, nextCursor: null };
  const diff = {
    policyId: 'cart-lifetime',
    from: { id: entry.id, label: 'release-1', recordedAt: entry.recordedAt },
    to: { id: 'current', label: 'Current effective values', recordedAt: null },
    changes: [
      {
        path: '/settings/lifetimeDays/value',
        label: 'Cart lifetime: value',
        change: 'changed',
        before: 14,
        after: 30,
      },
    ],
  };
  const auditDetail = {
    event: {
      ref: `policy:${entry.id}`,
      source: 'policy',
      occurredAt: '2026-11-30T10:00:00.000Z',
      actor: 'ci:production',
      action: 'policy_deployment',
      outcome: 'succeeded',
      reason: 'Approved release',
      correlationId: '01KAY8H4A00000000000000001',
      entityType: 'policy',
      entityReference: 'cart-lifetime',
    },
    fields: [
      { key: 'deployment', label: 'Deployment', value: 'release-1' },
      { key: 'policy', label: 'Policy', value: 'Cart lifetime' },
    ],
  };
  it('opens an audit destination containing actual policy evidence', async () => {
    const { container } = await renderRoute(auditDetail, 200, `/audit/${entry.id}`);
    expect(container.textContent).toContain('policy_deployment');
    expect(container.textContent).toContain('release-1');
    expect(container.textContent).toContain('ci:production');
    expect(container.textContent).toContain(entry.correlationId);
    expect(container.querySelector('time')?.getAttribute('datetime')).not.toBeNull();
    expect(container.querySelector('a[href="/audit"]')).not.toBeNull();
  });
  it('hides audit evidence on revoked access and shows missing records honestly', async () => {
    const { container, client, fetchMock } = await renderRoute(
      auditDetail,
      200,
      `/audit/${entry.id}`,
    );
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify({ message: 'Forbidden', statusCode: 403 }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        }),
    );
    await act(async () => {
      await client.invalidateQueries();
    });
    await settleQueries(client);
    expect(container.textContent).toContain('Access not permitted');
    expect(container.textContent).not.toContain('ci:production');
    expect(container.textContent).not.toContain(entry.correlationId);
  });
  it('does not invent an audit record when it cannot be found', async () => {
    const { container } = await renderRoute(
      { message: 'Policy audit record not found', statusCode: 404 },
      404,
      `/audit/${entry.id}`,
    );
    expect(container.textContent).not.toContain('policy_deployment');
    expect(container.textContent).not.toContain('ci:production');
  });
  it('renders a structured diff from a shareable selection', async () => {
    const { container, fetchMock } = await renderRoute(
      payload,
      200,
      `/policies?policy=cart-lifetime&from=${entry.id}&to=current`,
      history,
      200,
      diff,
    );
    expect(container.textContent).toContain('Compare snapshots');
    expect(container.textContent).toContain('Changed');
    expect(container.querySelector('[aria-label="Policy differences"]')?.textContent).toContain(
      '14',
    );
    expect(container.querySelector('[aria-label="Policy differences"]')?.textContent).toContain(
      '30',
    );
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes(`from=${entry.id}&to=current`)),
    ).toBe(true);
  });
  it('shows an explicit no-differences result', async () => {
    const { container } = await renderRoute(payload, 200, '/policies', history);
    expect(container.textContent).toContain('No policy differences between these selections');
  });
  it('rejects identical selections without fetching a comparison', async () => {
    const { container, fetchMock } = await renderRoute(
      payload,
      200,
      '/policies?from=current&to=current',
      history,
    );
    expect(container.textContent).toContain('Select two different valid versions');
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/diff?'))).toBe(false);
  });
  it('hides cached differences after permission loss', async () => {
    const { container, fetchMock, client } = await renderRoute(
      payload,
      200,
      '/policies',
      history,
      200,
      diff,
    );
    expect(container.querySelector('[aria-label="Policy differences"]')).not.toBeNull();
    fetchMock.mockImplementation(
      async (url: string) =>
        new Response(
          JSON.stringify(
            String(url).includes('/diff?')
              ? { message: 'Forbidden', statusCode: 403 }
              : String(url).includes('/history')
                ? history
                : payload,
          ),
          {
            status: String(url).includes('/diff?') ? 403 : 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
    );
    await act(async () => {
      await client.invalidateQueries();
    });
    await settleQueries(client);
    expect(container.querySelector('[aria-label="Policy differences"]')).toBeNull();
    expect(container.textContent).toContain('Access not permitted');
  });
  it('distinguishes missing deployment evidence from no changes', async () => {
    const { container } = await renderRoute();
    expect(container.textContent).toContain('No deployment snapshots recorded');
    expect(container.textContent).toContain('Earlier policy changes are not available');
  });
  it('renders attributed snapshots with timestamps and real audit identifiers', async () => {
    const entry = {
      id: '01KAY8H4A00000000000000000',
      correlationId: '01KAY8H4A00000000000000001',
      deploymentRef: 'release-1',
      actor: 'ci:production',
      reason: 'Approved release',
      recordedAt: '2026-11-30T10:00:00.000Z',
      snapshot: payload.policies[0],
    };
    const { container } = await renderRoute(payload, 200, '/policies', {
      entries: [entry],
      hasMore: false,
      nextCursor: null,
    });
    expect(container.textContent).toContain('Recorded by ci:production');
    expect(container.textContent).toContain('Approved release');
    expect(container.querySelector(`time[datetime="${entry.recordedAt}"]`)).not.toBeNull();
    expect(container.querySelector('a[href="/audit/01KAY8H4A00000000000000000"]')).not.toBeNull();
  });
  it('hides cached history on permission loss while leaving independently authorized current values visible', async () => {
    const entry = {
      id: '01KAY8H4A00000000000000000',
      correlationId: '01KAY8H4A00000000000000001',
      deploymentRef: 'private-release',
      actor: 'private-actor',
      reason: 'Private reason',
      recordedAt: '2026-11-30T10:00:00.000Z',
      snapshot: payload.policies[0],
    };
    const { container, client, fetchMock } = await renderRoute(payload, 200, '/policies', {
      entries: [entry],
      hasMore: false,
      nextCursor: null,
    });
    expect(container.textContent).toContain('private-release');
    fetchMock.mockImplementation(
      async (url: string) =>
        new Response(
          JSON.stringify(
            String(url).includes('/history') ? { message: 'Forbidden', statusCode: 403 } : payload,
          ),
          {
            status: String(url).includes('/history') ? 403 : 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
    );
    await act(async () => {
      await client.invalidateQueries();
    });
    await settleQueries(client);
    expect(container.textContent).toContain('Access not permitted');
    expect(container.textContent).not.toContain('private-release');
    expect(container.textContent).not.toContain('private-actor');
    expect(container.textContent).toContain('30 days');
  });
  it('does not present forbidden history as an empty history', async () => {
    const { container } = await renderRoute(
      payload,
      200,
      '/policies',
      { message: 'Forbidden', statusCode: 403 },
      403,
    );
    expect(container.textContent).toContain('Access not permitted');
    expect(container.textContent).not.toContain('No deployment snapshots recorded');
  });
  it('renders verified policies and initial details without edit controls', async () => {
    const { container, fetchMock } = await renderRoute();
    expect(container.textContent).toContain('Cart lifetime');
    expect(container.textContent).toContain('30 days');
    expect(container.textContent).toContain('Read-only');
    expect(container.textContent).not.toMatch(/Save changes|Update policy|Edit policy/);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/admin/policies');
  });
  it('selects policy details and preserves deep-linked selection', async () => {
    const { container } = await renderRoute(payload, 200, '/policies?policy=reservation-hold');
    expect(container.textContent).toContain('60 minutes');
    const button = container.querySelector<HTMLButtonElement>('[aria-label="View Cart lifetime"]');
    await act(async () => button?.click());
    expect(container.textContent).toContain('30 days');
    expect(button?.getAttribute('aria-pressed')).toBe('true');
  });
  it('does not silently select another policy for an unknown identifier', async () => {
    const { container } = await renderRoute(payload, 200, '/policies?policy=missing');
    expect(container.textContent).toContain('Policy not found');
    expect(container.textContent).not.toContain('30 days');
  });
  it('shows an honest empty state', async () => {
    const { container } = await renderRoute({ policies: [] });
    expect(container.textContent).toContain('No policies available');
    expect(container.textContent).not.toContain('30 days');
  });
  it('hides policies when access is denied', async () => {
    const { container } = await renderRoute({ message: 'Forbidden', statusCode: 403 }, 403);
    expect(container.textContent).toContain('Access not permitted');
    expect(container.textContent).not.toContain('Cart lifetime');
  });
  it('rejects unverified policy data', async () => {
    const { container } = await renderRoute({
      policies: [{ ...payload.policies[0], editable: true }],
    });
    expect(container.textContent).toContain('Data unavailable');
    expect(container.textContent).not.toContain('30 days');
  });
  it('hides previously loaded data after a permission failure', async () => {
    const { container, fetchMock, client } = await renderRoute();
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify({ message: 'Forbidden', statusCode: 403 }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        }),
    );
    await act(async () => {
      await client.invalidateQueries();
    });
    await settleQueries(client);
    expect(container.textContent).toContain('Access not permitted');
    expect(container.textContent).not.toContain('Cart lifetime');
  });
});
