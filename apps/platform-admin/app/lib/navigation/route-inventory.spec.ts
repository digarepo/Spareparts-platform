import { describe, expect, it } from 'vitest';

import {
  ADMIN_NAVIGATION_SECTIONS,
  ADMIN_ROUTES,
  findAdminRouteByPathname,
  getAdminBreadcrumbsForRoute,
  getAdminNavigationSections,
  getVisibleAdminNavigationItems,
  isAdminPageRoute,
} from './route-inventory';

describe('platform admin route inventory', () => {
  it('contains the authoritative Phase 10 route inventory exactly once', () => {
    const paths = ADMIN_ROUTES.map((route) => route.path);

    expect(paths).toEqual([
      '/',
      '/dashboard',
      '/tenants',
      '/tenants/:tenantId',
      '/policies',
      '/search-governance',
      '/fitment',
      '/categories',
      '/payments',
      '/audit',
      '/audit/:eventId',
      '/system/health',
      '/profile',
      '/settings',
      '/staff',
      '/staff/:staffId',
      '/roles',
    ]);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('defines the required navigation groups in stable order', () => {
    expect(ADMIN_NAVIGATION_SECTIONS.map((section) => [section.id, section.label])).toEqual([
      ['overview', 'Overview'],
      ['governance', 'Governance'],
      ['observability', 'Observability'],
      ['security-access', 'Security & Access'],
    ]);
  });

  it('assigns navigation routes to the intended information architecture groups', () => {
    const assignments = Object.fromEntries(
      ADMIN_ROUTES.filter(isAdminPageRoute)
        .filter((route) => route.navigation)
        .map((route) => [route.id, route.section]),
    );

    expect(assignments).toEqual({
      dashboard: 'overview',
      tenants: 'governance',
      policies: 'governance',
      'search-governance': 'governance',
      fitment: 'governance',
      categories: 'governance',
      payments: 'observability',
      audit: 'observability',
      'system-health': 'observability',
      staff: 'security-access',
      roles: 'security-access',
    });
  });

  it('keeps redirect and detail routes out of navigation while retaining access metadata', () => {
    const root = ADMIN_ROUTES.find((route) => route.path === '/');
    const tenantDetail = ADMIN_ROUTES.find((route) => route.id === 'tenant-detail');
    const auditDetail = ADMIN_ROUTES.find((route) => route.id === 'audit-detail');
    const staffDetail = ADMIN_ROUTES.find((route) => route.id === 'staff-detail');

    expect(root).toMatchObject({ kind: 'redirect', redirectTo: '/dashboard', navigation: false });
    expect(tenantDetail).toMatchObject({
      navigation: false,
      access: { action: 'view', resource: 'tenants' },
    });
    expect(auditDetail).toMatchObject({
      navigation: false,
      access: { action: 'view', resource: 'audit' },
    });
    expect(staffDetail).toMatchObject({
      navigation: false,
      access: { action: 'view', resource: 'staff' },
    });
  });

  it('records the required feature inventory for governed and operational routes', () => {
    const featuresByRoute = Object.fromEntries(
      ADMIN_ROUTES.filter(isAdminPageRoute).map((route) => [
        route.id,
        route.features.map((feature) => feature.id),
      ]),
    );

    expect(featuresByRoute.staff).toEqual(
      expect.arrayContaining([
        'invite-platform-staff',
        'disable-platform-staff',
        'revoke-staff-access',
      ]),
    );
    expect(featuresByRoute['tenant-detail']).toEqual(
      expect.arrayContaining(['suspend-reinstate-tenant', 'tenant-governance-flags']),
    );
    expect(featuresByRoute.policies).toEqual(
      expect.arrayContaining(['policy-history', 'policy-diff-view']),
    );
    expect(featuresByRoute.audit).toEqual(
      expect.arrayContaining(['audit-saved-views', 'audit-export']),
    );
    expect(featuresByRoute['search-governance']).toEqual(
      expect.arrayContaining(['synonyms-and-weights', 'reindex-operation']),
    );
  });
});

describe('findAdminRouteByPathname', () => {
  it('matches static, dynamic, and root routes', () => {
    expect(findAdminRouteByPathname('/')?.id).toBe('home-redirect');
    expect(findAdminRouteByPathname('/dashboard')?.id).toBe('dashboard');
    expect(findAdminRouteByPathname('/tenants/tenant_123')?.id).toBe('tenant-detail');
    expect(findAdminRouteByPathname('/audit/event_456')?.id).toBe('audit-detail');
    expect(findAdminRouteByPathname('/staff/staff_789')?.id).toBe('staff-detail');
    expect(findAdminRouteByPathname('/system/health')?.id).toBe('system-health');
  });

  it('normalizes query strings, fragments, and trailing slashes without partial matching', () => {
    expect(findAdminRouteByPathname('/tenants/tenant_123?tab=access#history')?.id).toBe(
      'tenant-detail',
    );
    expect(findAdminRouteByPathname('/tenants/')?.id).toBe('tenants');
    expect(findAdminRouteByPathname('/tenantsfoo')).toBeUndefined();
    expect(findAdminRouteByPathname('/tenants/tenant_123/extra')).toBeUndefined();
  });
});

describe('permission-filtered navigation inventory', () => {
  it('fails closed when permissions are absent or insufficient', () => {
    expect(getAdminNavigationSections(undefined)).toEqual([]);
    expect(getVisibleAdminNavigationItems([])).toEqual([]);
    expect(getVisibleAdminNavigationItems(['view:*', 'admin'])).toEqual([]);
  });

  it('returns only exact permission-visible navigation items and omits empty sections', () => {
    const sections = getAdminNavigationSections(['view:tenants', 'view:audit']);

    expect(sections.map((section) => section.id)).toEqual(['governance', 'observability']);
    expect(sections[0]?.items.map((item) => item.id)).toEqual(['tenants']);
    expect(sections[1]?.items.map((item) => item.id)).toEqual(['audit']);
  });

  it('does not expose detail routes as sidebar navigation items', () => {
    const items = getVisibleAdminNavigationItems([
      'view:dashboard',
      'view:tenants',
      'view:policies',
      'view:search-governance',
      'view:payments',
      'view:audit',
      'view:system-health',
      'view:staff',
      'view:roles',
    ]);

    expect(items.map((item) => item.id)).toEqual([
      'dashboard',
      'tenants',
      'policies',
      'search-governance',
      'payments',
      'audit',
      'system-health',
      'staff',
      'roles',
    ]);
    expect(items.some((item) => item.id.endsWith('-detail'))).toBe(false);
  });
});

describe('admin breadcrumb inventory', () => {
  it('builds hierarchical breadcrumbs for every detail route without exposing record identifiers', () => {
    expect(getAdminBreadcrumbsForRoute('tenant-detail')).toEqual([
      {
        id: 'tenants',
        title: 'Tenants',
        path: '/tenants',
        href: '/tenants',
        current: false,
      },
      {
        id: 'tenant-detail',
        title: 'Tenant detail',
        path: '/tenants/:tenantId',
        href: undefined,
        current: true,
      },
    ]);
    expect(getAdminBreadcrumbsForRoute('staff-detail').map((item) => item.id)).toEqual([
      'staff',
      'staff-detail',
    ]);
    expect(getAdminBreadcrumbsForRoute('audit-detail').map((item) => item.id)).toEqual([
      'audit',
      'audit-detail',
    ]);
  });

  it('keeps top-level routes as single current items and fails closed for unknown routes', () => {
    expect(getAdminBreadcrumbsForRoute('tenants')).toEqual([
      {
        id: 'tenants',
        title: 'Tenants',
        path: '/tenants',
        href: undefined,
        current: true,
      },
    ]);
    expect(getAdminBreadcrumbsForRoute('missing-route')).toEqual([]);
  });

  it('uses only valid inventory parents for detail breadcrumbs', () => {
    const pageIds = new Set(ADMIN_ROUTES.filter(isAdminPageRoute).map((route) => route.id));

    for (const route of ADMIN_ROUTES.filter(isAdminPageRoute)) {
      if (route.breadcrumbParentId) {
        expect(pageIds.has(route.breadcrumbParentId)).toBe(true);
        expect(route.navigation).toBe(false);
      }
    }
  });
});
