// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdminQueryClient } from '../lib/query/query-client';
import PoliciesRoute from './policies';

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
async function renderRoute(body: unknown = payload, status = 200, path = '/policies') {
  window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
  const fetchMock = vi.fn().mockImplementation(
    async () =>
      new Response(JSON.stringify(body), {
        status,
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
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route element={<PoliciesRoute />} path="/policies" />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await act(async () => new Promise((r) => setTimeout(r, 0)));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
  return { container, fetchMock, client };
}
describe('PoliciesRoute', () => {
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
    expect(container.textContent).toContain('Access not permitted');
    expect(container.textContent).not.toContain('Cart lifetime');
  });
});
