// @vitest-environment jsdom

/**
 * Phase 11 integration smokes (TENANTUI11-200, TENANTUI11-202).
 *
 * @remarks
 * - 200: navigation and permission gating across viewer, operator, and
 *   tenant-admin profiles, plus forbidden-route decisions.
 * - 202: degraded semantics: explicit failure states, no fabricated data,
 *   and write suppression under uncertainty.
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';

import { SidebarProvider } from '@spareparts/ui/components/ui/sidebar';

import { MerchantSidebarNav } from '../../components/layout/merchant-sidebar-nav';
import { ForbiddenState } from '../../components/states/app-error-state';
import { evaluateRouteAccess } from '../auth/route-access';
import type { MerchantAuthState } from '../auth/types';
import { evaluateAdminDataDegradation, degradedBannerDescription } from '../errors/degraded-data';
import { getMerchantNavigationSections } from './route-inventory';
import { ApiError } from '../api/errors';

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

function renderNavigation(permissions: readonly string[] | undefined, route = '/') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => {
    root.render(
      <MemoryRouter initialEntries={[route]}>
        <SidebarProvider>
          <MerchantSidebarNav permissions={permissions} />
        </SidebarProvider>
      </MemoryRouter>,
    );
  });
  return { container };
}

function renderForbidden(requiredPermission?: string) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => {
    root.render(<ForbiddenState requiredPermission={requiredPermission} />);
  });
  return { container };
}

function tenantState(permissions: readonly string[]): MerchantAuthState {
  return {
    status: 'authenticated',
    user: {
      identityId: 'identity-1',
      accountId: 'account-1',
      scope: 'tenant',
      roles: [],
      permissions,
    },
  };
}

/** Read-only profile: only view grants, no action authority. */
const VIEWER_PERMISSIONS = [
  'view:dashboard',
  'view:catalog',
  'view:inventory',
  'view:orders',
  'view:fulfillment',
  'view:payments',
] as const;

/** Operator profile: catalog, inventory, and order operations. */
const OPERATOR_PERMISSIONS = [
  'view:dashboard',
  'view:catalog',
  'act:catalog',
  'view:inventory',
  'act:inventory',
  'view:orders',
  'act:orders',
  'view:fulfillment',
  'act:fulfillment',
] as const;

/** Tenant admin profile: staff and settings governance plus full visibility. */
const ADMIN_PERMISSIONS = [
  'view:dashboard',
  'view:catalog',
  'act:catalog',
  'view:inventory',
  'act:inventory',
  'view:orders',
  'act:orders',
  'view:fulfillment',
  'act:fulfillment',
  'view:payments',
  'view:staff',
  'act:staff',
  'view:settings',
  'act:settings',
  'view:audit',
] as const;

describe('TENANTUI11-200 navigation and permissions smoke', () => {
  it('viewer profile sees read surfaces but never staff, settings, or audit', () => {
    const hrefs = getMerchantNavigationSections(VIEWER_PERMISSIONS).flatMap((section) =>
      section.items.map((item) => item.path),
    );

    expect(hrefs).toEqual([
      '/dashboard',
      '/inventory',
      '/orders',
      '/fulfillment',
      '/notifications',
      '/payments',
      '/products',
    ]);
    expect(hrefs).not.toContain('/staff');
    expect(hrefs).not.toContain('/settings');
    expect(hrefs).not.toContain('/audit');
  });

  it('operator profile gains no store-governance surfaces', () => {
    const hrefs = getMerchantNavigationSections(OPERATOR_PERMISSIONS).flatMap((section) =>
      section.items.map((item) => item.path),
    );

    expect(hrefs).toContain('/products');
    expect(hrefs).toContain('/inventory');
    expect(hrefs).toContain('/orders');
    expect(hrefs).toContain('/fulfillment');
    expect(hrefs).not.toContain('/payments');
    expect(hrefs).not.toContain('/staff');
    expect(hrefs).not.toContain('/settings');
    expect(hrefs).not.toContain('/audit');
  });

  it('tenant admin profile sees the full navigation inventory', () => {
    const hrefs = getMerchantNavigationSections(ADMIN_PERMISSIONS).flatMap((section) =>
      section.items.map((item) => item.path),
    );

    expect(hrefs).toEqual([
      '/dashboard',
      '/inventory',
      '/orders',
      '/fulfillment',
      '/notifications',
      '/payments',
      '/products',
      '/audit',
      '/settings',
      '/staff',
    ]);
  });

  it('sidebar renders exactly the profile-visible links for each profile', () => {
    const viewer = renderNavigation(VIEWER_PERMISSIONS);
    expect(
      Array.from(viewer.container.querySelectorAll('nav a, a'))
        .map((link) => link.getAttribute('href'))
        .filter((href) => href?.startsWith('/')),
    ).not.toContain('/staff');

    const admin = renderNavigation(ADMIN_PERMISSIONS);
    const adminHrefs = Array.from(admin.container.querySelectorAll('a')).map((link) =>
      link.getAttribute('href'),
    );
    expect(adminHrefs).toContain('/staff');
    expect(adminHrefs).toContain('/settings');
    expect(adminHrefs).toContain('/audit');
  });

  it('forbidden route decisions are explicit and name the missing permission', () => {
    const viewerSettings = evaluateRouteAccess(tenantState([...VIEWER_PERMISSIONS]), {
      action: 'view',
      resource: 'settings',
    });
    expect(viewerSettings.kind).toBe('forbidden');
    if (viewerSettings.kind === 'forbidden') {
      expect(viewerSettings.requiredPermission).toBe('view:settings');
    }

    const forbidden = renderForbidden('view:settings');
    expect(forbidden.container.textContent).toContain('Access not permitted');
    expect(forbidden.container.textContent).toContain('Required permission: view:settings');
    expect(forbidden.container.textContent).toContain('No protected information is shown');
  });

  it('non-tenant scope and unauthenticated states never produce access', () => {
    const platformUser = evaluateRouteAccess(
      {
        status: 'authenticated',
        user: {
          identityId: 'i',
          accountId: 'a',
          scope: 'platform',
          roles: [],
          permissions: [...ADMIN_PERMISSIONS],
        },
      },
      { action: 'view', resource: 'dashboard' },
    );
    expect(platformUser.kind).toBe('forbidden');

    const unauthenticated = evaluateRouteAccess({ status: 'unauthenticated' }, undefined);
    expect(unauthenticated.kind).toBe('unauthenticated');
  });

  it('detail routes never appear as navigation items', () => {
    const items = getMerchantNavigationSections(ADMIN_PERMISSIONS).flatMap(
      (section) => section.items,
    );
    for (const item of items) {
      expect(item.path).not.toContain(':');
    }
  });
});

describe('TENANTUI11-202 degraded mode smoke', () => {
  const networkError = new ApiError({
    status: 0,
    code: 'NETWORK_ERROR',
    message: 'Network request failed',
  });
  const serverError = new ApiError({
    status: 503,
    code: 'HTTP_503',
    message: 'Service unavailable',
  });
  const contractError = new ApiError({
    status: 200,
    code: 'CONTRACT_VALIDATION_FAILED',
    message: 'Response contract validation failed',
  });
  const forbiddenError = new ApiError({ status: 403, code: 'HTTP_403', message: 'Forbidden' });

  it('network failure without verified data is unavailable and shows no replacement data', () => {
    const degradation = evaluateAdminDataDegradation(networkError, false);
    expect(degradation.mode).toBe('unavailable');
    expect(degradedBannerDescription(degradation)).toContain('No replacement or guessed data');
  });

  it('network failure with verified data degrades to explicitly stale rather than silently fresh', () => {
    const degradation = evaluateAdminDataDegradation(networkError, true);
    expect(degradation.mode).toBe('stale');
    expect(degradedBannerDescription(degradation)).toContain('stale-data warning');
  });

  it('server dependency failure follows the same explicit stale or unavailable semantics', () => {
    expect(evaluateAdminDataDegradation(serverError, false).mode).toBe('unavailable');
    expect(evaluateAdminDataDegradation(serverError, true).mode).toBe('stale');
  });

  it('contract validation failure hides data entirely and never falls back silently', () => {
    const degradation = evaluateAdminDataDegradation(contractError, true);
    expect(degradation.mode).toBe('hidden');
    expect(degradedBannerDescription(degradation)).toContain('not shown');
  });

  it('authorization failure hides data even when verified data exists', () => {
    const degradation = evaluateAdminDataDegradation(forbiddenError, true);
    expect(degradation.mode).toBe('hidden');
  });

  it('healthy state produces no degradation', () => {
    expect(evaluateAdminDataDegradation(undefined, true).mode).toBe('none');
    expect(evaluateAdminDataDegradation(undefined, false).mode).toBe('none');
  });

  it('write suppression: forbidden and unavailable route decisions expose no mutation authority', () => {
    // Writes are permission-gated through the same evaluateRouteAccess boundary as reads.
    // A viewer lacking act:catalog cannot reach catalog mutation surfaces.
    const viewerMutation = evaluateRouteAccess(tenantState([...VIEWER_PERMISSIONS]), {
      action: 'act',
      resource: 'catalog',
    });
    expect(viewerMutation.kind).toBe('forbidden');

    // Under degraded auth resolution the whole route tree fails closed.
    const degradedAuth = evaluateRouteAccess(
      { status: 'unavailable', reason: 'validation unavailable' },
      { action: 'act', resource: 'catalog' },
    );
    expect(degradedAuth.kind).toBe('unavailable');
    expect(degradedAuth.kind).not.toBe('allowed');
  });
});
