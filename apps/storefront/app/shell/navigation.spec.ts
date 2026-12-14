import { describe, expect, it } from 'vitest';
import { ROUTES, STOREFRONT_ROUTE_INVENTORY, storefrontRouteById } from './nav';

describe('storefront navigation inventory', () => {
  it('covers the authoritative fixed routes once each', () => {
    const paths = STOREFRONT_ROUTE_INVENTORY.map((route) => route.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        '/',
        '/search',
        '/cart',
        '/checkout',
        '/account',
        '/account/orders',
        '/account/notifications',
        '/account/profile',
        '/account/addresses',
        '/help',
        '/policies',
      ]),
    );
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('builds parameterized public and account routes consistently', () => {
    expect(ROUTES.category('brakes')).toBe('/categories/brakes');
    expect(ROUTES.product('product-1')).toBe('/products/product-1');
    expect(ROUTES.orderDetail('order-1')).toBe('/account/orders/order-1');
  });

  it('marks customer profile and address routes noindex', () => {
    expect(storefrontRouteById('profile')).toMatchObject({
      path: '/account/profile',
      indexing: 'noindex',
    });
    expect(storefrontRouteById('addresses')).toMatchObject({
      path: '/account/addresses',
      indexing: 'noindex',
    });
  });

  it('fails closed for unknown route identifiers', () => {
    expect(storefrontRouteById('help').path).toBe('/help');
    expect(() => storefrontRouteById('missing')).toThrow('Unknown storefront route');
  });
});
