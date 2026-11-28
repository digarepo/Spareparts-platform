import {
  SearchAttributeFiltersSchema,
  type SearchAttributeFilters,
} from '@spareparts/contracts/search';

const FORBIDDEN_FILTER_KEYS = new Set([
  'price',
  'pricing',
  'inventory',
  'stock',
  'quantity',
  'payment',
  'conversion',
  'revenue',
  'tenant',
  'tenantid',
  'tenant_id',
]);

export function validateSearchAttributeFilters(input: unknown): SearchAttributeFilters {
  const parsed = SearchAttributeFiltersSchema.parse(input ?? {});
  for (const key of Object.keys(parsed)) {
    if (FORBIDDEN_FILTER_KEYS.has(key.toLowerCase())) {
      throw new Error(`Unsafe or non-neutral search attribute filter: ${key}`);
    }
  }
  return Object.freeze(
    Object.fromEntries(
      Object.entries(parsed).map(([key, values]) => [key, Object.freeze([...new Set(values)])]),
    ),
  ) as SearchAttributeFilters;
}
