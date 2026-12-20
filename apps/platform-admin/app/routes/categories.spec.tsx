// @vitest-environment jsdom

import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAdminQueryClient } from '../lib/query/query-client';
import { PlatformAuthContext } from '../lib/auth';
import CategoriesRoute from './categories';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

const taxonomiesPayload = {
  taxonomies: [
    {
      id: '01HXYKJ2R5E4X2Y3Z4A5B6C7E1',
      parentId: null,
      label: 'Braking system',
      sortOrder: 10,
      metadata: {},
      isPlatformOwned: true,
      deletedAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: '01HXYKJ2R5E4X2Y3Z4A5B6C7E2',
      parentId: '01HXYKJ2R5E4X2Y3Z4A5B6C7E1',
      label: 'Brake pads',
      sortOrder: null,
      metadata: {},
      isPlatformOwned: true,
      deletedAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: '01HXYKJ2R5E4X2Y3Z4A5B6C7E3',
      parentId: null,
      label: 'Retired category',
      sortOrder: null,
      metadata: {},
      isPlatformOwned: true,
      deletedAt: '2026-02-01T00:00:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:00.000Z',
    },
  ],
  total: 3,
};

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => root.unmount());
  }
  document.body.innerHTML = '';
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function renderRoute(responsePayload: unknown = taxonomiesPayload, status = 200) {
  window.sessionStorage.setItem('pa.accessToken', 'test-platform-token');
  const fetchMock = vi.fn().mockImplementation(
    async () =>
      new Response(JSON.stringify(responsePayload), {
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
      <PlatformAuthContext.Provider
        value={{
          state: {
            status: 'authenticated',
            user: {
              identityId: 'identity_1',
              accountId: 'account_1',
              scope: 'platform',
              roles: ['platform_operations'],
              permissions: ['view:catalog-reference', 'act:catalog-reference'],
            },
          },
          refreshAuth: vi.fn(async () => undefined),
          clearLocalSession: vi.fn(),
        }}
      >
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={['/categories']}>
            <Routes>
              <Route element={<CategoriesRoute />} path="/categories" />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </PlatformAuthContext.Provider>,
    );
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

  return { container, fetchMock };
}

describe('CategoriesRoute', () => {
  it('renders the shared category tree with actions and deactivated badges', async () => {
    const { container } = await renderRoute();
    const text = container.textContent ?? '';
    expect(text).toContain('Braking system');
    expect(text).toContain('Brake pads');
    expect(text).toContain('Retired category');
    expect(text).toContain('Deactivated');
    expect(text).toContain('New root category');
    expect(text).toContain('Add child');
    expect(text).toContain('Deactivate');
  });

  it('shows the empty state honestly when no shared categories exist', async () => {
    const { container } = await renderRoute({ taxonomies: [], total: 0 });
    const text = container.textContent ?? '';
    expect(text).toContain('No shared categories exist');
    expect(text).toContain('Merchants cannot classify products');
  });

  it('shows an honest error state when the request fails', async () => {
    const { container } = await renderRoute({ message: 'failure' }, 500);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const text = container.textContent ?? '';
    expect(text).not.toContain('Braking system');
    expect(text.length).toBeGreaterThan(0);
  });
});
