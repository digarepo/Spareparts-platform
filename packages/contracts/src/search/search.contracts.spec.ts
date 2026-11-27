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
