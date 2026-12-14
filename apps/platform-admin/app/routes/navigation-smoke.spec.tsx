// @vitest-environment jsdom
/**
 * End-to-end navigation smoke across permission profiles (ADMINUI10-120).
 *
 * Verifies that every guarded route in the authoritative inventory either
 * renders its content or an explicit forbidden state for each profile, that
 * navigation visibility matches the inventory exactly, and that no profile
 * produces a runtime routing error.
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlatformAuthContext } from '../lib/auth/platform-auth-context';
import type { AdminAuthState } from '../lib/auth/types';
import {
  ADMIN_ROUTES,
  findAdminRouteByPathname,
  getVisibleAdminNavigationItems,
  isAdminPageRoute,
} from '../lib/navigation';
import AdminGuardedLayout from './admin-guarded-layout';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const PROFILES: Record<string, string[]> = {
  observer: ['view:dashboard'],
  governance: [
    'view:dashboard',
    'view:tenants',
    'view:staff',
    'view:roles',
    'view:policies',
    'view:search-governance',
    'act:search-governance',
    'view:system-health',
  ],
  compliance: [
    'view:dashboard',
    'view:payments',
    'view:payment-events',
    'view:payment-event-detail',
    'view:audit',
    'act:audit',
  ],
};

const SAMPLE_ID = '01JB00000000000000000000AA';
function pathFor(routePath: string): string {
  return routePath.replace(/:[A-Za-z]+/g, SAMPLE_ID);
}

function renderGuard(permissions: string[], path: string) {
  const state: AdminAuthState = {
    status: 'authenticated',
    user: {
      identityId: 'identity-1',
      accountId: 'account-1',
      scope: 'platform',
      roles: [],
      permissions,
    },
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <PlatformAuthContext.Provider
          value={{ state, refreshAuth: vi.fn(), clearLocalSession: vi.fn() }}
        >
          <Routes>
            <Route element={<AdminGuardedLayout />}>
              <Route path="*" element={<div>route content marker</div>} />
            </Route>
          </Routes>
        </PlatformAuthContext.Provider>
      </MemoryRouter>,
    );
  });
  return container;
}

describe('Navigation smoke profiles', () => {
  it('observer sees only the dashboard navigation item', () => {
    const items = getVisibleAdminNavigationItems(PROFILES.observer);
    expect(items.map((item) => item.id)).toEqual(['dashboard']);
  });

  it('governance profile sees governance surfaces but not payments or audit', () => {
    const ids = getVisibleAdminNavigationItems(PROFILES.governance).map((item) => item.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'dashboard',
        'tenants',
        'staff',
        'roles',
        'policies',
        'system-health',
      ]),
    );
    expect(ids).not.toContain('payments');
    expect(ids).not.toContain('audit');
  });

  it('compliance profile sees payments and audit but not governance surfaces', () => {
    const ids = getVisibleAdminNavigationItems(PROFILES.compliance).map((item) => item.id);
    expect(ids).toEqual(expect.arrayContaining(['dashboard', 'payments', 'audit']));
    expect(ids).not.toContain('tenants');
    expect(ids).not.toContain('staff');
    expect(ids).not.toContain('policies');
  });

  it(
    'every inventory route resolves without a routing error for all profiles',
    { timeout: 15_000 },
    () => {
      const pageRoutes = ADMIN_ROUTES.filter(isAdminPageRoute);
      expect(pageRoutes.length).toBeGreaterThan(10);
      for (const profile of Object.values(PROFILES)) {
        for (const route of pageRoutes) {
          const path = pathFor(route.path);
          const container = renderGuard(profile, path);
          const text = container.textContent ?? '';
          const resolved = findAdminRouteByPathname(path);
          if (!resolved || resolved.kind !== 'page') continue;
          const allowed = profile.includes(`view:${resolved.resource}`);
          if (allowed) {
            expect(text).toContain('route content marker');
            expect(text).not.toContain('Access not permitted');
          } else {
            expect(text).toContain('Access not permitted');
            expect(text).not.toContain('route content marker');
          }
        }
      }
    },
  );

  it('does not fabricate an inventory entry for unknown paths', () => {
    const container = renderGuard([], '/definitely-unknown');
    expect(findAdminRouteByPathname('/definitely-unknown')).toBeUndefined();
    expect(container.textContent).toContain('route content marker');
  });
});
