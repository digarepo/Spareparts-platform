import { describe, expect, it } from 'vitest';

import appRoutes from './routes';
import { ADMIN_ROUTES, isAdminPageRoute } from './lib/navigation';

interface RouteConfigEntryShape {
  path?: string;
  index?: boolean;
  children?: RouteConfigEntryShape[];
}

function collectConfiguredPaths(entries: readonly RouteConfigEntryShape[]): string[] {
  return entries.flatMap((entry) => {
    const ownPath = entry.index
      ? ['/']
      : entry.path
        ? [entry.path === '*' ? '*' : `/${entry.path}`]
        : [];
    return [...ownPath, ...(entry.children ? collectConfiguredPaths(entry.children) : [])];
  });
}

const NON_INVENTORY_PATHS = ['/sign-in', '/invite/accept'];

describe('platform-admin route configuration', () => {
  it('configures every authoritative inventory route exactly once', () => {
    const configuredPaths = collectConfiguredPaths(appRoutes as RouteConfigEntryShape[]).filter(
      (path) => path !== '*' && !NON_INVENTORY_PATHS.includes(path),
    );
    const inventoryPaths = ADMIN_ROUTES.map((route) => route.path);

    expect(configuredPaths).toEqual(expect.arrayContaining(inventoryPaths));
    expect(configuredPaths).toHaveLength(inventoryPaths.length);
    expect(new Set(configuredPaths).size).toBe(inventoryPaths.length);
  });

  it('configures the unauthenticated sign-in route outside the inventory', () => {
    const configuredPaths = collectConfiguredPaths(appRoutes as RouteConfigEntryShape[]);
    const inventoryPaths = ADMIN_ROUTES.map((route) => route.path);

    expect(configuredPaths).toContain('/sign-in');
    expect(inventoryPaths).not.toContain('/sign-in');
  });

  it('configures the public invitation-acceptance route outside the inventory', () => {
    const configuredPaths = collectConfiguredPaths(appRoutes as RouteConfigEntryShape[]);
    const inventoryPaths = ADMIN_ROUTES.map((route) => route.path);

    expect(configuredPaths).toContain('/invite/accept');
    expect(inventoryPaths).not.toContain('/invite/accept');
  });

  it('adds a guarded catch-all route after the inventory routes', () => {
    const paths = collectConfiguredPaths(appRoutes as RouteConfigEntryShape[]);

    expect(paths.at(-1)).toBe('*');
  });

  it('keeps detail routes in the inventory even though they are not sidebar items', () => {
    const detailRoutes = ADMIN_ROUTES.filter(
      (route) => isAdminPageRoute(route) && !route.navigation,
    ).map((route) => route.path);

    expect([...detailRoutes].sort()).toEqual(
      [
        '/audit/:eventId',
        '/profile',
        '/settings',
        '/staff/:staffId',
        '/tenants/:tenantId',
      ].sort(),
    );
  });
});
