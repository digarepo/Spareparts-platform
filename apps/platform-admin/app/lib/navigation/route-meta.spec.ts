import { describe, expect, it } from 'vitest';

import { ADMIN_ROUTES, isAdminPageRoute } from './route-inventory';
import { formatAdminDocumentTitle, getAdminRouteMeta } from './route-meta';

describe('platform admin route metadata', () => {
  it('formats document titles with the consistent application suffix', () => {
    expect(formatAdminDocumentTitle('Tenants')).toBe('Tenants | Platform Administration');
  });

  it('uses inventory titles and descriptions consistently for every page route', () => {
    for (const route of ADMIN_ROUTES.filter(isAdminPageRoute)) {
      expect(getAdminRouteMeta(route.id)).toEqual([
        { title: `${route.title} | Platform Administration` },
        { name: 'description', content: route.description },
      ]);
    }
  });

  it('does not expose concrete detail-record identifiers in generic document metadata', () => {
    for (const routeId of ['tenant-detail', 'staff-detail', 'audit-detail']) {
      const serialized = JSON.stringify(getAdminRouteMeta(routeId));

      expect(serialized).not.toContain('tenant_123');
      expect(serialized).not.toContain('staff_123');
      expect(serialized).not.toContain('event_123');
    }
  });

  it('fails closed for unknown route identifiers', () => {
    expect(() => getAdminRouteMeta('missing-route')).toThrow('Unknown admin route identifier');
  });
});
