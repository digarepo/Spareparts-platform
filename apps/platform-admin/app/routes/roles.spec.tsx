// @vitest-environment jsdom

import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAdminQueryClient } from '../lib/query/query-client';
import RolesRoute from './roles';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const rolesPayload = {
  roles: [
    {
      code: 'platform_admin',
      name: 'Platform administrator',
      description: 'Full platform governance access',
      permissions: [
        {
          code: 'act:staff',
          action: 'act',
          description: 'Perform staff governance actions',
        },
        {
          code: 'view:staff',
          action: 'view',
          description: null,
        },
      ],
      memberCount: 1,
    },
    {
      code: 'platform_auditor',
      name: 'Platform Auditor',
      description: null,
      permissions: [],
      memberCount: 0,
    },
  ],
};

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => root.unmount());
  }
  document.body.innerHTML = '';
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function renderRoute(responsePayload: unknown = rolesPayload, status = 200) {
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
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/roles']}>
          <Routes>
            <Route element={<RolesRoute />} path="/roles" />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

  return { container, fetchMock };
}

describe('RolesRoute', () => {
  it('renders the read-only roles list with the first role detail selected', async () => {
    const { container, fetchMock } = await renderRoute();

    expect(container.textContent).toContain('Roles & permissions');
    expect(container.textContent).toContain('Platform administrator');
    expect(container.textContent).toContain('platform_admin');
    expect(container.textContent).toContain('Platform Auditor');
    expect(container.textContent).toContain('1 member');
    expect(container.textContent).toContain('act:staff');
    expect(container.textContent).toContain('Perform staff governance actions');
    expect(container.textContent).toContain('view:staff');
    expect(container.textContent).toContain('Read-only');
    const [input] = fetchMock.mock.calls[0] as [string];
    expect(new URL(input, 'http://localhost:3003').pathname).toBe('/api/admin/roles');
  });

  it('switches the detail panel when a different role is selected', async () => {
    const { container } = await renderRoute();
    const auditorButton = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Platform Auditor'),
    );
    expect(auditorButton).not.toBeUndefined();

    await act(async () => auditorButton?.click());

    expect(container.textContent).toContain('0 members');
    expect(container.textContent).toContain('No description recorded.');
    expect(container.textContent).toContain('grants no platform permissions');
  });

  it('renders an explicit unavailable state without fabricated roles', async () => {
    const { container } = await renderRoute({ message: 'Forbidden' }, 403);

    expect(container.textContent).toContain('Roles unavailable');
    expect(container.textContent).not.toContain('Platform administrator');
  });
});
