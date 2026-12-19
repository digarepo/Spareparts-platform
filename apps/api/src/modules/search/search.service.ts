import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import type {
  SearchQuery,
  SearchResultEnvelope,
  SearchVisibilityContext,
} from '@spareparts/contracts/search';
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
import { SEARCH_ADAPTER, SEARCH_PROVIDER } from './search.tokens';
import { SearchRelevanceConfigService } from './search-relevance-config.service';
import { MetricsHooks, safeObserve } from '../../infrastructure/observability';
import { AuthContextManager } from '../../prisma/auth-context.extension';
import { getRequestContext } from '../../infrastructure/request-context';

@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);

  constructor(
    @Inject(SEARCH_ADAPTER) private readonly adapter: ProductSearchAdapter,
    private readonly relevanceConfig: SearchRelevanceConfigService,
    private readonly metrics: MetricsHooks,
    @Inject(SEARCH_PROVIDER)
    private readonly searchProvider: 'postgres' | 'elasticsearch' = 'postgres',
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
        return await this.executeWithinSearchAuthorizationContext(visibility.context, async () => {
          return await this.adapter.searchProducts({
            context: visibility.context,
            query,
            relevance,
          });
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
        this.logProviderFailure(error, query);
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

  private async executeWithinSearchAuthorizationContext<T>(
    context: SearchVisibilityContext,
    operation: () => Promise<T>,
  ): Promise<T> {
    if (AuthContextManager.getContext()) {
      return await operation();
    }
    if (context.scope === 'customer' && context.actorId === 'anonymous') {
      return await AuthContextManager.withPublicReadContext(operation, {
        allowTransactionalRawReads: true,
      });
    }
    throw new Error(`Search authorization context is missing for ${context.scope} search`);
  }

  private logProviderFailure(error: SearchUnavailableError, query: SearchQuery): void {
    const original = error.cause ?? error;
    const errorCode =
      original && typeof original === 'object' && 'code' in original
        ? (original as { code?: unknown }).code
        : undefined;
    const errorStatus =
      original && typeof original === 'object' && 'statusCode' in original
        ? (original as { statusCode?: unknown }).statusCode
        : undefined;
    const structuredCode =
      typeof errorCode === 'string' || typeof errorCode === 'number' ? errorCode : undefined;
    const structuredStatus = typeof errorStatus === 'number' ? errorStatus : undefined;
    this.logger.warn('Search provider execution failed', {
      provider: this.searchProvider,
      correlationId: currentCorrelationId(),
      errorName: original instanceof Error ? original.name : typeof original,
      errorCode: structuredCode,
      errorStatus: structuredStatus,
      errorMessage:
        structuredCode !== undefined || structuredStatus !== undefined
          ? undefined
          : diagnosticErrorMessage(original, query),
    });
  }
}

function currentCorrelationId(): string | undefined {
  try {
    return getRequestContext().correlationId;
  } catch {
    return undefined;
  }
}

function diagnosticErrorMessage(error: unknown, query: SearchQuery): string {
  if (!(error instanceof Error)) return 'non-error rejection';
  const firstLine = (error.message.split('\n')[0] ?? error.name).slice(0, 500);
  return redactSearchInput(firstLine, query).slice(0, 300);
}

function redactSearchInput(message: string, query: SearchQuery): string {
  const inputs = new Set(
    [
      query.query,
      ...query.categoryIds,
      query.fitVehicleId,
      ...Object.values(query.attributes).flat(),
    ].filter((value): value is string => typeof value === 'string' && value.length > 0),
  );
  let output = message;
  for (const value of [...inputs].sort((a, b) => b.length - a.length)) {
    output = output.split(value).join('[redacted-search-input]');
  }
  return output
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/(postgres(?:ql)?|redis|https?):\/\/[^\s/@]+:[^\s/@]+@/gi, '$1://[redacted]@')
    .replace(/\b(password|passwd|pwd|secret|token)=([^\s]+)/gi, '$1=[redacted]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]')
    .replace(/\b[0-9A-HJKMNP-TV-Z]{26}\b/g, '[redacted-id]');
}
