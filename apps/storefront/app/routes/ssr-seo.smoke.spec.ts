import { describe, expect, it } from 'vitest';

import { meta as homeMeta } from './home';
import { meta as searchMeta } from './search';
import { meta as productMeta } from './product';
import { meta as accountProfileMeta } from './account-profile';
import { meta as accountAddressesMeta } from './account-addresses';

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
});
