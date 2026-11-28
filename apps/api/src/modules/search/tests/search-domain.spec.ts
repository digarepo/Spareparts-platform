import { describe, expect, it } from 'vitest';
import {
  assertNeutralFieldWeights,
  assertSearchResultVisible,
  buildProductSearchDocument,
  evaluateSearchVisibility,
  normalizeSearchQuery,
  planSearchProjection,
  SearchVisibilityError,
} from '@spareparts/domains/search';

describe('search domain value objects and visibility', () => {
  it('normalizes bounded queries and rejects unsafe commercial filters', () => {
    const parsed = normalizeSearchQuery({ query: '  brake   pad  ', page: 1, limit: 10 });
    expect(parsed.query).toBe('brake pad');
    expect(() =>
      normalizeSearchQuery({ query: 'brake', attributes: { price: ['cheap'] } }),
    ).toThrow('Unsafe');
  });

  it('fails closed for missing or ambiguous visibility context', () => {
    expect(() => evaluateSearchVisibility({ scope: 'tenant', actorId: 'a' })).toThrow(
      SearchVisibilityError,
    );
    expect(() =>
      evaluateSearchVisibility({ scope: 'customer', actorId: 'a', tenantId: 't' }),
    ).toThrow(SearchVisibilityError);
  });

  it('applies the most restrictive result inclusion rule', () => {
    const customer = evaluateSearchVisibility({ scope: 'customer', actorId: 'anonymous' });
    expect(() => assertSearchResultVisible({ tenantId: 't', status: 'draft' }, customer)).toThrow(
      SearchVisibilityError,
    );
    expect(() =>
      assertSearchResultVisible({ tenantId: 't', status: 'published' }, customer),
    ).not.toThrow();

    const tenant = evaluateSearchVisibility({ scope: 'tenant', actorId: 'a', tenantId: 't' });
    expect(() => assertSearchResultVisible({ tenantId: 'other', status: 'draft' }, tenant)).toThrow(
      SearchVisibilityError,
    );
  });
});

describe('search ranking neutrality', () => {
  it('rejects commercial or operational ranking fields', () => {
    expect(() => assertNeutralFieldWeights({ name: 3 })).not.toThrow();
    expect(() => assertNeutralFieldWeights({ pricing: 3 } as never)).toThrow('not approved');
  });
});

describe('search projection plan', () => {
  const product = {
    id: '01J9Z7E3X0V1C2B3N4M5A6S7D8',
    tenantId: 'tenant-a',
    slug: 'brake-pad',
    name: 'Brake Pad',
    status: 'published' as const,
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    variants: [
      {
        sku: 'BP-1',
        name: 'Front',
        attributes: { material: 'ceramic', position: 'front' },
      },
    ],
    taxonomy: [],
  };

  it('creates explicit trigger plans with deterministic idempotency keys', () => {
    const first = planSearchProjection({
      trigger: 'product_published',
      tenantId: 'tenant-a',
      productIds: ['b', 'a'],
    });
    const second = planSearchProjection({
      trigger: 'product_published',
      tenantId: 'tenant-a',
      productIds: ['a', 'b'],
    });
    expect(first.idempotencyKey).toBe(second.idempotencyKey);
  });

  it('projects only approved catalog discovery fields', () => {
    const document = buildProductSearchDocument(product, new Date('2026-01-02T00:00:00Z'));
    expect(document.entityType).toBe('product');
    expect(document.attributes.material).toEqual(['ceramic']);
    expect(document).not.toHaveProperty('price');
    expect(document).not.toHaveProperty('inventory');
  });

  it('rejects forbidden payment and inventory data in projection input attributes', () => {
    expect(() =>
      buildProductSearchDocument({
        ...product,
        variants: [{ ...product.variants[0]!, attributes: { inventoryQuantity: 3 } }],
      }),
    ).toThrow('Forbidden');
  });
});
