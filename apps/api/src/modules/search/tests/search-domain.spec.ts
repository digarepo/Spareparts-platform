import { describe, expect, it } from 'vitest';
import {
  assertNeutralFieldWeights,
  assertSearchResultVisible,
  buildProductSearchDocument,
  evaluateSearchVisibility,
  expandEdgeYearKeys,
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

  it('excludes compound keys carrying forbidden commercial tokens', () => {
    const document = buildProductSearchDocument({
      ...product,
      variants: [
        {
          ...product.variants[0]!,
          attributes: { unit_price: 42, paymentTerms: 'net30', 'stock-level': 7 },
        },
      ],
    });

    // Token-aware enforcement closes the exact-match evasion: unit_price,
    // paymentTerms, and stock-level all carry forbidden commercial tokens
    // even though none is the bare enumerated key.
    expect(document.attributeText).not.toContain('42');
    expect(document.attributeText).not.toContain('net30');
    expect(document.attributeText).not.toContain('7');
    expect(document.attributes).not.toHaveProperty('unit_price');
    expect(document.attributes).not.toHaveProperty('paymentTerms');
  });

  it('keeps legitimate part attributes whose tokens are not commercial terms', () => {
    const document = buildProductSearchDocument({
      ...product,
      variants: [
        {
          ...product.variants[0]!,
          attributes: { conversion_kit: 'yes', quantity_per_pack: 4, part_number: 'BP-9' },
        },
      ],
    });

    // conversion is forbidden only as an exact key because conversion kits
    // are genuine part attributes in this domain; quantity is never a
    // forbidden token because quantity_per_pack describes the part, not
    // inventory. Token matching must not become substring matching.
    expect(document.attributeText).toContain('yes');
    expect(document.attributeText).toContain('4');
    expect(document.attributeText).toContain('BP-9');
    expect(document.attributes).toHaveProperty('conversion_kit');
    expect(document.attributes).toHaveProperty('quantity_per_pack');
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

describe('fitment projection (Domain AO)', () => {
  const vehicle = { yearStart: 2006, yearEnd: 2013 };
  const openEndedVehicle = { yearStart: 2015, yearEnd: 2100 };
  const indexedAt = new Date('2026-01-02T00:00:00Z');

  const baseProduct = {
    id: '01J9Z7E3X0V1C2B3N4M5A6S7D8',
    tenantId: 'tenant-a',
    slug: 'brake-pad',
    name: 'Brake Pad',
    status: 'published' as const,
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    variants: [],
    taxonomy: [],
  };

  it('expands a full-span edge across the vehicle years', () => {
    const keys = expandEdgeYearKeys(
      { vehicleId: 'veh-1', yearStart: null, yearEnd: null, vehicle },
      2028,
    );
    expect(keys).toHaveLength(8);
    expect(keys[0]).toBe('veh-1:2006');
    expect(keys[7]).toBe('veh-1:2013');
  });

  it('constrains expansion to the declared subrange and never broadens it', () => {
    const keys = expandEdgeYearKeys(
      { vehicleId: 'veh-1', yearStart: 2010, yearEnd: 2012, vehicle },
      2028,
    );
    expect(keys).toEqual(['veh-1:2010', 'veh-1:2011', 'veh-1:2012']);
  });

  it('caps open-ended vehicle spans at the bounded horizon instead of the sentinel', () => {
    const keys = expandEdgeYearKeys(
      { vehicleId: 'veh-2', yearStart: null, yearEnd: null, vehicle: openEndedVehicle },
      2028,
    );
    expect(keys[0]).toBe('veh-2:2015');
    expect(keys[keys.length - 1]).toBe('veh-2:2028');
    expect(keys.some((key) => key.endsWith(':2100'))).toBe(false);
  });

  it('returns no keys when edge and vehicle spans do not overlap', () => {
    expect(
      expandEdgeYearKeys({ vehicleId: 'veh-1', yearStart: 2020, yearEnd: 2021, vehicle }, 2028),
    ).toEqual([]);
  });

  it('projects positive edges as exact year keys and vehicle ids', () => {
    const document = buildProductSearchDocument(
      {
        ...baseProduct,
        fitment: [
          { vehicleId: 'veh-1', kind: 'fit', yearStart: null, yearEnd: null, vehicle },
        ],
      },
      indexedAt,
    );
    expect(document.fitmentFitVehicleIds).toEqual(['veh-1']);
    expect(document.fitmentFitKeys).toContain('veh-1:2006');
    expect(document.fitmentFitKeys).toHaveLength(8);
  });

  it('exclusions win over overlapping positive assertions inside discovery', () => {
    const document = buildProductSearchDocument(
      {
        ...baseProduct,
        fitment: [
          { vehicleId: 'veh-1', kind: 'fit', yearStart: null, yearEnd: null, vehicle },
          { vehicleId: 'veh-1', kind: 'exclusion', yearStart: 2010, yearEnd: 2011, vehicle },
        ],
      },
      indexedAt,
    );
    expect(document.fitmentFitKeys).not.toContain('veh-1:2010');
    expect(document.fitmentFitKeys).not.toContain('veh-1:2011');
    expect(document.fitmentFitKeys).toContain('veh-1:2006');
    expect(document.fitmentExcludedKeys).toEqual(['veh-1:2010', 'veh-1:2011']);
    // Partial exclusion: the vehicle must not count as fully excluded.
    expect(document.fitmentExcludedFullVehicleIds).toEqual([]);
  });

  it('marks full-span exclusions so yearless buyers are protected', () => {
    const document = buildProductSearchDocument(
      {
        ...baseProduct,
        fitment: [
          { vehicleId: 'veh-1', kind: 'fit', yearStart: null, yearEnd: null, vehicle },
          { vehicleId: 'veh-1', kind: 'exclusion', yearStart: null, yearEnd: null, vehicle },
        ],
      },
      indexedAt,
    );
    expect(document.fitmentExcludedFullVehicleIds).toEqual(['veh-1']);
    // Exclusion covers everything, so no fit keys survive at all.
    expect(document.fitmentFitKeys).toEqual([]);
  });

  it('combines multiple partial exclusions into full coverage', () => {
    const document = buildProductSearchDocument(
      {
        ...baseProduct,
        fitment: [
          { vehicleId: 'veh-1', kind: 'exclusion', yearStart: 2006, yearEnd: 2009, vehicle },
          { vehicleId: 'veh-1', kind: 'exclusion', yearStart: 2010, yearEnd: 2013, vehicle },
        ],
      },
      indexedAt,
    );
    expect(document.fitmentExcludedFullVehicleIds).toEqual(['veh-1']);
  });

  it('projects nothing when the product has no declared edges', () => {
    const document = buildProductSearchDocument(baseProduct, indexedAt);
    expect(document.fitmentFitVehicleIds).toEqual([]);
    expect(document.fitmentFitKeys).toEqual([]);
    expect(document.fitmentExcludedVehicleIds).toEqual([]);
  });
});
