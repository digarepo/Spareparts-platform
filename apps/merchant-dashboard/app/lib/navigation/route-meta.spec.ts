import { describe, expect, it } from 'vitest';

import { MERCHANT_ROUTES, isMerchantPageRoute } from './route-inventory';
import { formatMerchantDocumentTitle, getMerchantRouteMeta } from './route-meta';

describe('merchant dashboard route metadata', () => {
  it('formats document titles with the consistent application suffix', () => {
    expect(formatMerchantDocumentTitle('Tenants')).toBe('Tenants | Merchant Dashboard');
  });

  it('uses inventory titles and descriptions consistently for every page route', () => {
    for (const route of MERCHANT_ROUTES.filter(isMerchantPageRoute)) {
      expect(getMerchantRouteMeta(route.id)).toEqual([
        { title: `${route.title} | Merchant Dashboard` },
        { name: 'description', content: route.description },
      ]);
    }
  });

  it('does not expose concrete detail-record identifiers in generic document metadata', () => {
    for (const routeId of ['product-detail', 'staff-detail']) {
      const serialized = JSON.stringify(getMerchantRouteMeta(routeId));

      expect(serialized).not.toContain('product_123');
      expect(serialized).not.toContain('staff_123');
    }
  });

  it('fails closed for unknown route identifiers', () => {
    expect(() => getMerchantRouteMeta('missing-route')).toThrow(
      'Unknown merchant route identifier',
    );
  });
});
