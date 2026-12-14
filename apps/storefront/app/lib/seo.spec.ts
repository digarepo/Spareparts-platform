import { describe, expect, it } from 'vitest';

import {
  canonicalQueryString,
  canonicalStorefrontUrl,
  normalizeSeoDescription,
  resolveStorefrontPublicOrigin,
  storefrontMetadata,
} from './seo';

describe('storefront SEO metadata', () => {
  it('uses the configured absolute public origin before the request origin', () => {
    expect(
      resolveStorefrontPublicOrigin(
        'http://192.168.1.3:3001/products/abc',
        'https://shop.example.com/',
      ),
    ).toBe('https://shop.example.com');
  });

  it('falls back to the SSR request origin in local development', () => {
    expect(canonicalStorefrontUrl('/products/abc', 'http://192.168.1.3:3001/products/abc')).toBe(
      'http://192.168.1.3:3001/products/abc',
    );
  });

  it('builds complete absolute canonical and OpenGraph metadata', () => {
    expect(
      storefrontMetadata({
        title: 'Brake pads',
        description: 'Front brake pads for compact cars.',
        canonicalUrl: 'https://shop.example.com/products/01ABC',
        type: 'product',
      }),
    ).toEqual([
      { title: 'Brake pads | LeMekina' },
      { name: 'description', content: 'Front brake pads for compact cars.' },
      { tagName: 'link', rel: 'canonical', href: 'https://shop.example.com/products/01ABC' },
      { property: 'og:title', content: 'Brake pads | LeMekina' },
      { property: 'og:description', content: 'Front brake pads for compact cars.' },
      { property: 'og:type', content: 'product' },
      { property: 'og:url', content: 'https://shop.example.com/products/01ABC' },
      { property: 'og:site_name', content: 'LeMekina' },
      { property: 'og:image', content: 'https://shop.example.com/icons/icon-512.png' },
      { property: 'og:image:alt', content: 'LeMekina brand icon' },
      { name: 'twitter:card', content: 'summary' },
      { name: 'twitter:image', content: 'https://shop.example.com/icons/icon-512.png' },
    ]);
  });

  it('normalizes long descriptions and marks non-indexable routes explicitly', () => {
    const metadata = storefrontMetadata({
      title: 'Search',
      description: `  Discovery   ${'x'.repeat(320)}  `,
      canonicalUrl: 'https://shop.example.com/search?q=brakes',
      noIndex: true,
    });

    const description = metadata.find((entry) => 'name' in entry && entry.name === 'description');
    expect(
      description && 'content' in description && typeof description.content === 'string'
        ? description.content.length
        : 0,
    ).toBeLessThanOrEqual(300);
    expect(metadata).toContainEqual({ name: 'robots', content: 'noindex,follow' });
  });

  it('normalizes whitespace without inventing missing descriptions', () => {
    expect(normalizeSeoDescription('  Genuine\nparts   for everyday cars  ')).toBe(
      'Genuine parts for everyday cars',
    );
  });

  it('serializes canonical query state in caller-controlled order', () => {
    expect(
      canonicalQueryString([
        ['q', 'brake pads'],
        ['category', 'cat-1'],
        ['page', 2],
        ['ignored', undefined],
      ]),
    ).toBe('?q=brake+pads&category=cat-1&page=2');
  });
});
