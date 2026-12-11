import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { SearchResultEnvelope, SearchVisibilityContext } from '@spareparts/contracts/search';
import { SearchResultEnvelopeSchema } from '@spareparts/contracts/search';
import { ZodError } from 'zod';
import {
  assertSearchResultVisible,
  assertNeutralFieldWeights,
  assertValidSearchPagination,
  evaluateSearchVisibility,
  executeWithSearchAvailability,
  normalizeSearchQuery,
  SearchUnavailableError,
  SearchVisibilityError,
} from '@spareparts/domains/search';
import type { ProductSearchAdapter } from '@spareparts/search-infrastructure';
import { SEARCH_ADAPTER } from './search.tokens';
import { SearchRelevanceConfigService } from './search-relevance-config.service';
import { MetricsHooks, safeObserve } from '../../infrastructure/observability';

@Injectable()
export class SearchService {
  constructor(
    @Inject(SEARCH_ADAPTER) private readonly adapter: ProductSearchAdapter,
    private readonly relevanceConfig: SearchRelevanceConfigService,
    private readonly metrics: MetricsHooks,
  ) {}

  async searchProducts(
    rawQuery: unknown,
    contextInput: SearchVisibilityContext,
  ): Promise<SearchResultEnvelope> {
    const visibility = evaluateSearchVisibility(contextInput);
    const query = normalizeSearchQuery(rawQuery);
    assertValidSearchPagination(query);
    const relevance = await this.relevanceConfig.effectiveConfigFor(visibility.context);
    assertNeutralFieldWeights(relevance.fieldWeights);

    let envelope: unknown;
    const started = performance.now();
    try {
      envelope = await executeWithSearchAvailability(async () => {
        return await this.adapter.searchProducts({
          context: visibility.context,
          query,
          relevance,
        });
      });
      safeObserve('search_query_metrics', () => {
        this.metrics.incrementCounter('search_queries_total', {
          route_class: 'search',
          result: 'success',
        });
        this.metrics.observeLatency('search_query_duration_ms', performance.now() - started, {
          route_class: 'search',
          result: 'success',
        });
      });
    } catch (error) {
      safeObserve('search_query_metrics', () => {
        this.metrics.incrementCounter('search_queries_total', {
          route_class: 'search',
          result: error instanceof SearchUnavailableError ? 'unavailable' : 'error',
        });
      });
      if (error instanceof SearchUnavailableError) {
        throw new ServiceUnavailableException('Search is temporarily unavailable');
      }
      throw error;
    }

    let parsed: SearchResultEnvelope;
    try {
      parsed = SearchResultEnvelopeSchema.parse(envelope);
    } catch (error) {
      if (error instanceof ZodError) {
        throw new ServiceUnavailableException(
          'Search provider returned an invalid result envelope',
        );
      }
      throw error;
    }

    for (const result of parsed.results) {
      try {
        assertSearchResultVisible({ tenantId: result.tenantId, status: result.status }, visibility);
      } catch (error) {
        if (error instanceof SearchVisibilityError) {
          throw new ServiceUnavailableException('Search provider returned unsafe results');
        }
        throw error;
      }
    }
    return parsed;
  }
}
