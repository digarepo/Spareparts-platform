import { describe, expect, it } from 'vitest';

import { ProductListViewSchema, TaxonomyListViewSchema, VariantViewSchema } from './catalog.views';

/**
 * Contract-boundary regression tests (STOREUI12-003).
 *
 * @remarks
 * Postgres returns `null` for empty columns — the schemas must accept
 * `null` where the API emits it and still reject structurally wrong
 * payloads so the UI never renders fabricated data.
 */
describe('ProductListViewSchema', () => {
  const valid = {
    id: 'p1',
    tenantId: 't1',
    name: 'Brake Pads',
    slug: 'brake-pads',
    status: 'published',
    description: null,
    tags: [],
    taxonomyIds: [],
  };

  it('accepts a product with a null description', () => {
    const parsed = ProductListViewSchema.safeParse({ products: [valid] });
    expect(parsed.success).toBe(true);
  });

  it('rejects a product missing required fields', () => {
    const parsed = ProductListViewSchema.safeParse({
      products: [{ ...valid, name: undefined }],
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a non-list payload', () => {
    expect(ProductListViewSchema.safeParse({ ok: false }).success).toBe(false);
  });

  it('preserves the API pagination envelope when present', () => {
    const parsed = ProductListViewSchema.safeParse({
      products: [valid],
      pagination: { page: 0, limit: 24, total: 1, totalPages: 1 },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.pagination?.totalPages).toBe(1);
  });
});

describe('VariantViewSchema', () => {
  it('accepts the inventory-authoritative availability projection', () => {
    const parsed = VariantViewSchema.safeParse({
      id: 'v1',
      productId: 'p1',
      sku: 'BP-1',
      name: 'Front',
      attributes: { price: '2850' },
      price: 2850,
      availability: { tracked: true, sellable: true, quantity: 12 },
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts the untracked availability state with a null quantity', () => {
    const parsed = VariantViewSchema.safeParse({
      id: 'v1',
      productId: 'p1',
      sku: 'BP-1',
      name: 'Front',
      price: 2850,
      availability: { tracked: false, sellable: false, quantity: null },
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts null attributes and missing price (unpriced variant)', () => {
    const parsed = VariantViewSchema.safeParse({
      id: 'v1',
      productId: 'p1',
      sku: 'BP-1',
      name: 'Front',
      attributes: null,
    });
    expect(parsed.success).toBe(true);
  });
});

describe('TaxonomyListViewSchema', () => {
  it('accepts null metadata and parentId', () => {
    const parsed = TaxonomyListViewSchema.safeParse({
      taxonomies: [{ id: 't1', parentId: null, label: 'Brakes', metadata: null }],
      total: 1,
    });
    expect(parsed.success).toBe(true);
  });
});
