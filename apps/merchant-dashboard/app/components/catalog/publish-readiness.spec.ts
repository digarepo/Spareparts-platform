import { describe, expect, it } from 'vitest';

import type { MerchantProductDetail } from '../../lib/catalog/catalog';
import { deriveReadinessItems } from './publish-readiness';

function product(overrides: Partial<MerchantProductDetail>): MerchantProductDetail {
  return {
    id: 'p1',
    name: 'Brake pads',
    slug: 'brake-pads',
    description: null,
    status: 'draft',
    publishedAt: null,
    createdAt: '2026-03-01T12:00:00.000Z',
    updatedAt: '2026-03-01T12:00:00.000Z',
    variants: [],
    media: [],
    ...overrides,
  } as MerchantProductDetail;
}

const pricedVariant = {
  id: 'v1',
  sku: 'BP-1',
  name: 'Standard',
  description: null,
  price: 150,
  availability: { tracked: false, sellable: false, quantity: null },
};

describe('deriveReadinessItems', () => {
  it('reports missing variant and price for an empty draft', () => {
    const items = deriveReadinessItems(product({}));
    expect(items.find((i) => i.key === 'variant')?.satisfied).toBe(false);
    expect(items.find((i) => i.key === 'price')?.satisfied).toBe(false);
  });

  it('reports satisfied requirements for a priced variant', () => {
    const items = deriveReadinessItems(
      product({ variants: [pricedVariant] as never, description: 'OEM fit' }),
    );
    expect(items.find((i) => i.key === 'variant')?.satisfied).toBe(true);
    expect(items.find((i) => i.key === 'price')?.satisfied).toBe(true);
    expect(items.find((i) => i.key === 'description')?.satisfied).toBe(true);
  });

  it('treats unpriced variants as an unsatisfied price requirement', () => {
    const items = deriveReadinessItems(
      product({ variants: [{ ...pricedVariant, price: null }] as never }),
    );
    expect(items.find((i) => i.key === 'variant')?.satisfied).toBe(true);
    expect(items.find((i) => i.key === 'price')?.satisfied).toBe(false);
  });

  it('marks image and description as optional, never required', () => {
    const items = deriveReadinessItems(product({}));
    expect(items.find((i) => i.key === 'image')?.required).toBe(false);
    expect(items.find((i) => i.key === 'description')?.required).toBe(false);
    expect(items.find((i) => i.key === 'variant')?.required).toBe(true);
    expect(items.find((i) => i.key === 'price')?.required).toBe(true);
  });
});
