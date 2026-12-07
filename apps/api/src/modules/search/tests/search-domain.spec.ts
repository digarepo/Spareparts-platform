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

  it('excludes forbidden financial and inventory keys from indexed content', () => {
    const document = buildProductSearchDocument({
      ...product,
      variants: [
        {
          ...product.variants[0]!,
          attributes: { material: 'ceramic', inventoryQuantity: 3, price: 1500, stock: 8 },
        },
      ],
    });

    // Forbidden keys never become searchable attributes, and their values
    // never leak into free-text attribute content.
    expect(document.attributes.material).toEqual(['ceramic']);
    expect(document.attributes).not.toHaveProperty('inventoryQuantity');
    expect(document.attributes).not.toHaveProperty('price');
    expect(document.attributes).not.toHaveProperty('stock');
    expect(document.attributeText).not.toContain('3');
    expect(document.attributeText).not.toContain('1500');
    expect(document.attributeText).not.toContain('8');
  });

  it('excludes forbidden keys nested inside otherwise safe attributes', () => {
    const document = buildProductSearchDocument({
      ...product,
      variants: [
        {
          ...product.variants[0]!,
          attributes: { specs: { material: 'ceramic', price: 99 } },
        },
      ],
    });

    const flattened = JSON.stringify(document.attributes);
    expect(flattened).not.toContain('99');
  });

  it('keeps unsafe-key values discoverable as text without a structured field', () => {
    const document = buildProductSearchDocument({
      ...product,
      variants: [
        { ...product.variants[0]!, attributes: { 'Part Number': 'BP-2201', material: 'ceramic' } },
      ],
    });

    expect(document.attributes).not.toHaveProperty('Part Number');
    expect(document.attributes.material).toEqual(['ceramic']);
    expect(document.attributeText).toContain('BP-2201');
  });

  it('documents exact-match enumeration: compound keys are not the bare forbidden key', () => {
    const document = buildProductSearchDocument({
      ...product,
      variants: [{ ...product.variants[0]!, attributes: { unit_price: 42 } }],
    });

    // unit_price normalizes to unitprice, which is not the enumerated key
    // price. Compound-key evasion is a known boundary limitation: exact
    // enumeration avoids false positives on legitimate part attributes
    // (for example conversion kits) that substring matching would exclude.
    expect(document.attributeText).toContain('42');
  });

  it('excludes exact forbidden keys regardless of separator style', () => {
    const document = buildProductSearchDocument({
      ...product,
      variants: [
        { ...product.variants[0]!, attributes: { 'inventory_quantity': 3, stockquantity: 5 } },
      ],
    });

    expect(document.attributeText).not.toContain('3');
    expect(document.attributeText).not.toContain('5');
    expect(document.attributes).not.toHaveProperty('inventory_quantity');
    expect(document.attributes).not.toHaveProperty('stockquantity');
  });
});
