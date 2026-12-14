import { describe, expect, it } from 'vitest';
import {
  SearchQuerySchema,
  SearchResultEnvelopeSchema,
  SearchSynonymMutationSchema,
  SearchVisibilityContextSchema,
  SearchWeightMutationSchema,
} from './index';

describe('search visibility context contracts', () => {
  it('requires tenant id exactly for tenant scope', () => {
    expect(SearchVisibilityContextSchema.safeParse({ scope: 'tenant', actorId: 'a' }).success).toBe(
      false,
    );
    expect(
      SearchVisibilityContextSchema.safeParse({ scope: 'tenant', actorId: 'a', tenantId: 't' })
        .success,
    ).toBe(true);
    expect(
      SearchVisibilityContextSchema.safeParse({ scope: 'customer', actorId: 'a', tenantId: 't' })
        .success,
    ).toBe(false);
  });
});

describe('search query contracts', () => {
  it('bounds pagination and rejects unsafe blank relevance browsing', () => {
    expect(SearchQuerySchema.safeParse({ query: 'brake', page: 0 }).success).toBe(false);
    expect(SearchQuerySchema.safeParse({ query: '' }).success).toBe(false);
    expect(SearchQuerySchema.safeParse({ query: 'brake', limit: 50 }).success).toBe(true);
  });
});

describe('search fitment query contracts', () => {
  it('accepts restrictive vehicle narrowing with an optional year', () => {
    const withYear = SearchQuerySchema.parse({
      query: 'brake',
      fitVehicleId: '01J9Z7E3X0V1C2B3N4M5A6S7D8',
      fitYear: 2010,
    });
    expect(withYear.fitVehicleId).toBe('01J9Z7E3X0V1C2B3N4M5A6S7D8');
    expect(withYear.fitYear).toBe(2010);
    const withoutYear = SearchQuerySchema.parse({
      query: 'brake',
      fitVehicleId: '01J9Z7E3X0V1C2B3N4M5A6S7D8',
    });
    expect(withoutYear.fitYear).toBeUndefined();
  });

  it('rejects a model year without a vehicle and years outside bounds', () => {
    expect(() => SearchQuerySchema.parse({ query: 'brake', fitYear: 2010 })).toThrow();
    expect(() =>
      SearchQuerySchema.parse({
        query: 'brake',
        fitVehicleId: '01J9Z7E3X0V1C2B3N4M5A6S7D8',
        fitYear: 1850,
      }),
    ).toThrow();
  });
});

describe('search result contracts', () => {
  it('requires explicit non-authoritative eventual consistency semantics', () => {
    const result = SearchResultEnvelopeSchema.safeParse({
      authoritative: false,
      consistency: 'eventual',
      asOf: new Date().toISOString(),
      warnings: [],
      results: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    });
    expect(result.success).toBe(true);
  });
});

describe('search governance contracts', () => {
  it('rejects tenant identifiers on global relevance mutations', () => {
    expect(
      SearchSynonymMutationSchema.safeParse({
        scope: 'global',
        tenantId: 'tenant',
        key: 'brakes',
        terms: ['brake', 'braking'],
        reason: 'improve discovery',
      }).success,
    ).toBe(false);
    expect(
      SearchWeightMutationSchema.safeParse({
        scope: 'global',
        key: 'product_field_weights',
        weights: { name: 3 },
        reason: 'neutral relevance tuning',
      }).success,
    ).toBe(true);
  });
});
