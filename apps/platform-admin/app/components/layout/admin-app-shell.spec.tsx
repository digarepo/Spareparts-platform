// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SidebarProvider } from '@spareparts/ui/components/ui/sidebar';

import { PlatformAuthContext } from '../../lib/auth/platform-auth-context';
import type { AdminAuthState } from '../../lib/auth/types';
import { AdminAppShell } from './admin-app-shell';
import { AdminSidebarNav } from './admin-sidebar-nav';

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

function platformState(permissions: readonly string[], scope = 'platform'): AdminAuthState {
  return {
    status: 'authenticated',
    user: {
      identityId: 'identity-1',
      accountId: 'account-1',
      scope,
      roles: [],
      permissions,
    },
  };
}

function renderWithRouter(node: React.ReactNode, route = '/') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);

  act(() => {
    root.render(<MemoryRouter initialEntries={[route]}>{node}</MemoryRouter>);
  });

  return { container, root };
}

function renderNavigation(node: React.ReactNode, route = '/') {
  return renderWithRouter(<SidebarProvider>{node}</SidebarProvider>, route);
}

function renderShell(state: AdminAuthState, route = '/') {
  return renderWithRouter(
    <PlatformAuthContext.Provider
      value={{
        state,
        refreshAuth: vi.fn(async () => undefined),
        clearLocalSession: vi.fn(),
      }}
    >
      <AdminAppShell>
        <div>Route content</div>
      </AdminAppShell>
    </PlatformAuthContext.Provider>,
    route,
  );
}

describe('AdminSidebarNav', () => {
  it('fails closed and hides all links when permissions are absent', () => {
    const { container } = renderNavigation(<AdminSidebarNav permissions={undefined} />);

    expect(container.querySelectorAll('a')).toHaveLength(0);
    expect(container.textContent).toContain('No accessible administration areas.');
  });

  it('renders only exact permission-visible items and omits empty sections', () => {
    const { container } = renderNavigation(
      <AdminSidebarNav permissions={['view:tenants', 'view:audit']} />,
    );
    const links = Array.from(container.querySelectorAll('a'));

    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/tenants', '/audit']);
    expect(container.textContent).toContain('Governance');
    expect(container.textContent).toContain('Observability');
    expect(container.textContent).not.toContain('Security & Access');
    expect(container.textContent).not.toContain('Platform staff');
  });

  it('marks the parent navigation item active on detail routes and preserves touch targets', () => {
    const { container } = renderNavigation(
      <AdminSidebarNav permissions={['view:tenants']} />,
      '/tenants/tenant_123',
    );
    const link = container.querySelector('a[href="/tenants"]');

    expect(link?.getAttribute('aria-current')).toBe('page');
    expect(link?.className).toContain('min-h-11');
    expect(link?.getAttribute('data-active')).toBe('true');
    expect(link?.getAttribute('data-slot')).toBe('sidebar-menu-button');
    expect(link?.getAttribute('data-sidebar')).toBe('menu-button');
  });

  it('renders navigation placeholders while access is resolving', () => {
    const { container } = renderNavigation(
      <AdminSidebarNav permissions={['view:tenants']} isLoading />,
    );

    expect(container.querySelector('[aria-label="Loading navigation"]')).not.toBeNull();
    expect(container.querySelectorAll('a')).toHaveLength(0);
  });
});

describe('AdminAppShell', () => {
  it('composes the shell landmark structure and always displays the platform-scope indicator', () => {
    const { container } = renderShell(platformState(['view:tenants']));

    const main = container.querySelector('main#admin-main-content');
    expect(main?.textContent).toContain('Route content');
    const shellHeader = container.querySelector('header');
    expect(shellHeader).not.toBeNull();
    expect(main?.contains(shellHeader)).toBe(false);
    expect(main?.parentElement?.className).toContain('peer-data-[variant=inset]');
    expect(main?.parentElement?.contains(shellHeader)).toBe(true);
    expect(container.querySelector('a[href="#admin-main-content"]')?.textContent).toContain(
      'Skip to main content',
    );
    expect(container.querySelector('[data-slot="sidebar"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Toggle navigation"]')).not.toBeNull();
    const workspaceLink = container.querySelector('header a[href="/"]');
    expect(workspaceLink?.textContent).toContain('Admin');
    expect(workspaceLink?.className).not.toContain('max-[399px]:hidden');
    expect(container.textContent).toContain('Platform Scope');
  });

  it('uses platform-scope permissions for navigation and hides inaccessible routes', () => {
    const { container } = renderShell(platformState(['view:tenants', 'view:roles']));
    const hrefs = Array.from(container.querySelectorAll('nav a')).map((link) =>
      link.getAttribute('href'),
    );

    expect(hrefs).toEqual(['/tenants', '/roles']);
    expect(hrefs).not.toContain('/staff');
    expect(hrefs).not.toContain('/tenants/tenant_123');
  });

  it('does not reveal navigation to unauthenticated or non-platform users', () => {
    const unauthenticated = renderShell({ status: 'unauthenticated' });
    expect(unauthenticated.container.querySelectorAll('nav a')).toHaveLength(0);
    expect(unauthenticated.container.textContent).toContain(
      'Sign in to view accessible administration areas.',
    );

    const tenantScoped = renderShell(platformState(['view:tenants'], 'tenant'));
    expect(tenantScoped.container.querySelectorAll('nav a')).toHaveLength(0);
    expect(tenantScoped.container.textContent).toContain(
      'Platform administration is not available for this account scope.',
    );
  });

  it('labels the explicit development preview user so mock access cannot be mistaken for real access', () => {
    const { container } = renderShell({
      status: 'authenticated',
      user: {
        identityId: 'dev-preview-platform-identity',
        accountId: 'dev-preview-platform-account',
        scope: 'platform',
        roles: ['dev-preview-platform-admin'],
        permissions: ['view:tenants'],
      },
    });

    expect(container.textContent).toContain('UI preview');
    expect(container.textContent).toContain('Platform Scope');
  });
});
