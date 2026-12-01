// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AdminShellRouteErrorBoundary } from '../components/states';
import { PlatformAuthContext } from '../lib/auth/platform-auth-context';
import type { AdminAuthState } from '../lib/auth/types';
import AdminGuardedLayout from './admin-guarded-layout';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => {
      root.unmount();
    });
  }
  document.body.innerHTML = '';
});

function authenticatedPlatform(permissions: readonly string[]): AdminAuthState {
  return {
    status: 'authenticated',
    user: {
      identityId: 'identity-1',
      accountId: 'account-1',
      scope: 'platform',
      roles: [],
      permissions,
    },
  };
}

function renderGuard(state: AdminAuthState, path: string) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);

  act(() => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <PlatformAuthContext.Provider
          value={{
            state,
            refreshAuth: vi.fn(async () => undefined),
            clearLocalSession: vi.fn(),
          }}
        >
          <Routes>
            <Route path="/sign-in" element={<div>sign-in route</div>} />
            <Route element={<AdminGuardedLayout />}>
              <Route path="*" element={<div>privileged route content</div>} />
            </Route>
          </Routes>
        </PlatformAuthContext.Provider>
      </MemoryRouter>,
    );
  });

  return { container, root };
}

describe('AdminGuardedLayout', () => {
  it('redirects unauthenticated deep links to the chrome-free sign-in route', () => {
    const { container } = renderGuard({ status: 'unauthenticated' }, '/tenants/tenant_123');

    expect(container.textContent).toContain('sign-in route');
    expect(container.textContent).not.toContain('privileged route content');
    expect(container.querySelector('nav, aside')).toBeNull();
  });

  it('keeps loading deep links in a safe pending state', () => {
    const { container } = renderGuard({ status: 'loading' }, '/audit/event_123');

    expect(container.textContent).toContain('Checking platform access');
    expect(container.textContent).not.toContain('privileged route content');
  });

  it('forbids authenticated users outside platform scope', () => {
    const state: AdminAuthState = {
      status: 'authenticated',
      user: {
        identityId: 'identity-1',
        accountId: 'account-1',
        scope: 'tenant',
        tenantId: 'tenant-1',
        roles: [],
        permissions: ['view:tenants'],
      },
    };
    const { container } = renderGuard(state, '/tenants');

    expect(container.textContent).toContain('Access not permitted');
    expect(container.textContent).not.toContain('privileged route content');
  });

  it('requires the exact inventory permission for deep-linked detail routes', () => {
    const { container } = renderGuard(authenticatedPlatform(['view:audit']), '/tenants/tenant_123');

    expect(container.textContent).toContain('Access not permitted');
    expect(container.textContent).toContain('Required permission: view:tenants');
    expect(container.textContent).not.toContain('privileged route content');
  });

  it('renders deep-linked route content only when the exact permission is present', () => {
    const { container } = renderGuard(
      authenticatedPlatform(['view:tenants']),
      '/tenants/tenant_123',
    );

    expect(container.textContent).toContain('privileged route content');
    expect(container.textContent).not.toContain('Access not permitted');
  });

  it('still requires platform scope for paths outside the inventory', () => {
    const tenantState: AdminAuthState = {
      status: 'authenticated',
      user: {
        identityId: 'identity-1',
        accountId: 'account-1',
        scope: 'tenant',
        tenantId: 'tenant-1',
        roles: [],
        permissions: [],
      },
    };
    const { container } = renderGuard(tenantState, '/definitely-not-a-page');

    expect(container.textContent).toContain('Access not permitted');
    expect(container.textContent).not.toContain('privileged route content');
  });
});

describe('AdminShellRouteErrorBoundary', () => {
  it('replaces failures with safe copy and does not render backend or exception details', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);

    act(() => {
      root.render(
        <AdminShellRouteErrorBoundary
          error={new Error('sensitive backend failure with tenant secret')}
        />,
      );
    });

    expect(container.textContent).toContain('Unable to load content');
    expect(container.textContent).not.toContain('sensitive backend failure');
    expect(container.textContent).not.toContain('tenant secret');
  });
});
