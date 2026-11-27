import {
  SearchQueryInputSchema,
  SearchQuerySchema,
  type SearchQuery,
} from '@spareparts/contracts/search';
import { validateSearchAttributeFilters } from './search-filters.vo';

export function normalizeSearchQuery(input: unknown): SearchQuery {
  const parsed = SearchQuerySchema.parse(SearchQueryInputSchema.parse(input));
  if (/\p{Cc}/u.test(parsed.query)) {
    throw new Error('Search query must not contain control characters');
  }
  return Object.freeze({
    ...parsed,
    query: parsed.query.trim().replace(/\s+/g, ' '),
    categoryIds: Object.freeze([...new Set(parsed.categoryIds)]) as unknown as string[],
    attributes: validateSearchAttributeFilters(parsed.attributes),
  }) as SearchQuery;
}

export function assertValidSearchPagination(query: SearchQuery): void {
  if (!Number.isInteger(query.page) || query.page < 1 || query.page > 1000) {
    throw new Error('Search page is outside the supported bound');
  }
  if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 50) {
    throw new Error('Search limit is outside the supported bound');
  }
}
