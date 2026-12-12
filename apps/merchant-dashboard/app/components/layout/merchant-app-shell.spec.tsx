// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SidebarProvider } from '@spareparts/ui/components/ui/sidebar';

import { MerchantAuthContext } from '../../lib/auth/merchant-auth-context';
import type { MerchantAuthState } from '../../lib/auth/types';
import { MerchantAppShell } from './merchant-app-shell';
import { MerchantSidebarNav } from './merchant-sidebar-nav';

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

function platformState(permissions: readonly string[], scope = 'tenant'): MerchantAuthState {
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
    root.render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={[route]}>{node}</MemoryRouter>
      </QueryClientProvider>,
    );
  });

  return { container, root };
}

function renderNavigation(node: React.ReactNode, route = '/') {
  return renderWithRouter(<SidebarProvider>{node}</SidebarProvider>, route);
}

function renderShell(state: MerchantAuthState, route = '/') {
  return renderWithRouter(
    <MerchantAuthContext.Provider
      value={{
        state,
        refreshAuth: vi.fn(async () => undefined),
        clearLocalSession: vi.fn(),
      }}
    >
      <MerchantAppShell>
        <div>Route content</div>
      </MerchantAppShell>
    </MerchantAuthContext.Provider>,
    route,
  );
}

describe('MerchantSidebarNav', () => {
  it('fails closed and hides all links when permissions are absent', () => {
    const { container } = renderNavigation(<MerchantSidebarNav permissions={undefined} />);

    expect(container.querySelectorAll('a')).toHaveLength(0);
    expect(container.textContent).toContain('No accessible administration areas.');
  });

  it('renders only exact permission-visible items and omits empty sections', () => {
    const { container } = renderNavigation(
      <MerchantSidebarNav permissions={['view:catalog', 'view:dashboard']} />,
    );
    const links = Array.from(container.querySelectorAll('a'));

    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/dashboard', '/products']);
    expect(container.textContent).toContain('Overview');
    expect(container.textContent).toContain('Store');
    expect(container.textContent).not.toContain('Operations');
    expect(container.textContent).not.toContain('Staff');
  });

  it('marks the parent navigation item active on detail routes and preserves touch targets', () => {
    const { container } = renderNavigation(
      <MerchantSidebarNav permissions={['view:catalog']} />,
      '/products/product_123',
    );
    const link = container.querySelector('a[href="/products"]');

    expect(link?.getAttribute('aria-current')).toBe('page');
    expect(link?.className).toContain('min-h-11');
    expect(link?.getAttribute('data-active')).toBe('true');
    expect(link?.getAttribute('data-slot')).toBe('sidebar-menu-button');
    expect(link?.getAttribute('data-sidebar')).toBe('menu-button');
  });

  it('renders navigation placeholders while access is resolving', () => {
    const { container } = renderNavigation(
      <MerchantSidebarNav permissions={['view:catalog']} isLoading />,
    );

    expect(container.querySelector('[aria-label="Loading navigation"]')).not.toBeNull();
    expect(container.querySelectorAll('a')).toHaveLength(0);
  });
});

describe('MerchantAppShell', () => {
  it('composes the shell landmark structure and always displays the platform-scope indicator', () => {
    const { container } = renderShell(platformState(['view:catalog']));

    const main = container.querySelector('main#merchant-main-content');
    expect(main?.textContent).toContain('Route content');
    const shellHeader = container.querySelector('header');
    expect(shellHeader).not.toBeNull();
    expect(main?.contains(shellHeader)).toBe(false);
    expect(main?.parentElement?.className).toContain('peer-data-[variant=inset]');
    expect(main?.parentElement?.contains(shellHeader)).toBe(true);
    expect(container.querySelector('a[href="#merchant-main-content"]')?.textContent).toContain(
      'Skip to main content',
    );
    expect(container.querySelector('[data-slot="sidebar"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Toggle navigation"]')).not.toBeNull();
    const workspaceLink = container.querySelector('header a[href="/"]');
    expect(workspaceLink?.textContent).toContain('Merchant');
    expect(workspaceLink?.className).not.toContain('max-[399px]:hidden');
    expect(container.textContent).toContain('Store scope');
  });

  it('uses platform-scope permissions for navigation and hides inaccessible routes', () => {
    const { container } = renderShell(platformState(['view:catalog', 'view:staff']));
    const hrefs = Array.from(container.querySelectorAll('nav a')).map((link) =>
      link.getAttribute('href'),
    );

    expect(hrefs).toEqual(['/products', '/staff']);
    expect(hrefs).not.toContain('/dashboard');
    expect(hrefs).not.toContain('/products/product_123');
  });

  it('does not reveal navigation to unauthenticated or non-tenant users', () => {
    const unauthenticated = renderShell({ status: 'unauthenticated' });
    expect(unauthenticated.container.querySelectorAll('nav a')).toHaveLength(0);
    expect(unauthenticated.container.textContent).toContain(
      'Sign in to view accessible store areas.',
    );

    const tenantScoped = renderShell(platformState(['view:catalog'], 'platform'));
    expect(tenantScoped.container.querySelectorAll('nav a')).toHaveLength(0);
    expect(tenantScoped.container.textContent).toContain(
      'The store workspace is not available for this account scope.',
    );
  });

  it('labels the explicit development preview user so mock access cannot be mistaken for real access', () => {
    const { container } = renderShell({
      status: 'authenticated',
      user: {
        identityId: 'dev-preview-tenant-identity',
        accountId: 'dev-preview-tenant-account',
        scope: 'tenant',
        roles: ['dev-preview-merchant-dashboard'],
        permissions: ['view:catalog'],
      },
    });

    expect(container.textContent).toContain('UI preview');
    expect(container.textContent).toContain('Store scope');
  });
});
