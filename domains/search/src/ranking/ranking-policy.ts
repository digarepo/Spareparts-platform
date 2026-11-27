export const SEARCH_ALLOWED_RANKING_FACTORS = Object.freeze([
  'text_match',
  'explicit_filters',
  'locale_analysis',
] as const);

export const SEARCH_FORBIDDEN_RANKING_FACTORS = Object.freeze([
  'pricing',
  'inventory',
  'conversion',
  'sales_performance',
  'payment_outcome',
  'platform_revenue',
  'tenant_profitability',
] as const);

export const SEARCH_RANKABLE_FIELDS = Object.freeze([
  'name',
  'description',
  'sku',
  'category',
  'attributes',
] as const);

export type SearchRankableField = (typeof SEARCH_RANKABLE_FIELDS)[number];

export function assertNeutralRankingField(field: string): asserts field is SearchRankableField {
  if (!(SEARCH_RANKABLE_FIELDS as readonly string[]).includes(field)) {
    throw new Error(`Ranking field is not approved or neutral: ${field}`);
  }
}

export function assertNeutralFieldWeights(weights: Record<string, number | undefined>): void {
  for (const [field, weight] of Object.entries(weights)) {
    if (weight === undefined) continue;
    assertNeutralRankingField(field);
    if (!Number.isFinite(weight) || weight < 0 || weight > 10) {
      throw new Error(`Ranking weight for ${field} must be between 0 and 10`);
    }
  }
}

export function deterministicTieBreaker(): Array<Record<string, 'asc'>> {
  return [{ product_id: 'asc' }];
}

export function searchExplainabilityHint() {
  return Object.freeze({
    matchedFields: ['name', 'description', 'sku', 'category', 'attributes'],
    rankingFactors: [...SEARCH_ALLOWED_RANKING_FACTORS],
    deterministicTieBreaker: 'product_id' as const,
  });
}
