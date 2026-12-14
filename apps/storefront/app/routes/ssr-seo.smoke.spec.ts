import { describe, expect, it } from 'vitest';

import { meta as homeMeta } from './home';
import { meta as searchMeta } from './search';
import { meta as productMeta } from './product';
import { meta as accountProfileMeta } from './account-profile';
import { meta as accountAddressesMeta } from './account-addresses';
import { meta as accountMeta } from './account';
import { meta as accountSignInMeta } from './account-sign-in';
import { meta as cartMeta } from './cart';
import { meta as categoryMeta } from './category';
import { meta as checkoutMeta } from './checkout';
import { meta as helpMeta } from './help';
import { loader as notFoundLoader, meta as notFoundMeta } from './not-found';
import { meta as orderDetailMeta } from './order-detail';
import { meta as ordersMeta } from './orders';
import { meta as policiesMeta } from './policies';

function byKey(tags: any[], key: string, value: string) {
  return tags.find((tag) => tag[key] === value)?.content;
}

describe('STOREUI12-200 SSR SEO smoke metadata', () => {
  it('home metadata includes canonical and OpenGraph basics', () => {
    const tags = homeMeta({ data: { canonicalUrl: 'https://shop.example/' } } as any) as any[];
    expect(tags[0]!.title).toContain('Find the right part');
    expect(byKey(tags, 'name', 'description')).toContain('automotive parts');
    expect(byKey(tags, 'property', 'og:url')).toBe('https://shop.example/');
    expect(tags.find((tag) => tag.rel === 'canonical')?.href).toBe('https://shop.example/');
  });

  it('search metadata is query-aware and noindexed', () => {
    const tags = searchMeta({
      data: { canonicalUrl: 'https://shop.example/search?q=brake', query: 'brake' },
    } as any) as any[];
    expect(tags[0]!.title).toContain('brake');
    expect(byKey(tags, 'name', 'robots')).toBe('noindex,follow');
  });

  it('customer profile and address metadata are private and noindexed', () => {
    for (const meta of [accountProfileMeta, accountAddressesMeta]) {
      const tags = meta({} as never) as any[];
      expect(byKey(tags, 'name', 'robots')).toBe('noindex,nofollow');
      expect(tags.find((tag) => tag.rel === 'canonical')).toBeUndefined();
    }
  });

  it('product metadata uses product name, description, canonical, and product type', () => {
    const tags = productMeta({
      params: { productId: 'product-1' },
      data: {
        productName: 'Oil filter',
        description: 'Genuine filter',
        canonicalUrl: 'https://shop.example/products/product-1',
      },
    } as any) as any[];
    expect(tags[0]!.title).toContain('Oil filter');
    expect(byKey(tags, 'name', 'description')).toBe('Genuine filter');
    expect(byKey(tags, 'property', 'og:type')).toBe('product');
    expect(tags.find((tag) => tag.rel === 'canonical')?.href).toBe(
      'https://shop.example/products/product-1',
    );
  });

  it('category metadata uses the category label and canonical URL', () => {
    const tags = categoryMeta({
      params: { categorySlug: 'brakes' },
      data: { categoryLabel: 'Brakes', canonicalUrl: 'https://shop.example/categories/brakes' },
    } as any) as any[];
    expect(tags[0]!.title).toContain('Brakes');
    expect(tags.find((tag) => tag.rel === 'canonical')?.href).toBe(
      'https://shop.example/categories/brakes',
    );
    expect(byKey(tags, 'name', 'robots')).toBeUndefined();
  });

  it('public help and policy pages are indexable with canonical URLs', () => {
    for (const [meta, path] of [
      [helpMeta, '/help'],
      [policiesMeta, '/policies'],
    ] as const) {
      const tags = meta({} as never) as any[];
      expect(byKey(tags, 'name', 'robots')).toBeUndefined();
      expect(tags.find((tag) => tag.rel === 'canonical')?.href).toMatch(new RegExp(`${path}$`));
    }
  });

  it('cart, checkout, account, order, and not-found pages are noindexed without canonicals', () => {
    for (const meta of [
      cartMeta,
      checkoutMeta,
      accountMeta,
      accountSignInMeta,
      ordersMeta,
      orderDetailMeta,
      notFoundMeta,
    ]) {
      const tags = meta({} as never) as any[];
      expect(tags[0]!.title).toBeTruthy();
      expect(byKey(tags, 'name', 'robots')).toBe('noindex,nofollow');
      expect(tags.find((tag) => tag.rel === 'canonical')).toBeUndefined();
    }
  });

  it('unknown routes respond with HTTP 404 instead of a soft 404', () => {
    const result = notFoundLoader() as unknown as { init: ResponseInit | null };
    expect(result.init?.status).toBe(404);
  });
});
