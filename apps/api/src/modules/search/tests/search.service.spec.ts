import { MetricsHooks } from '../../../infrastructure/observability';
import { describe, expect, it, vi } from 'vitest';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { SearchService } from '../search.service';
import { AuthContextManager } from '../../../prisma/auth-context.extension';
import { runWithRequestContext } from '../../../infrastructure/request-context';

const productId = '01J9Z7E3X0V1C2B3N4M5A6S7D8';

function envelope(status: 'draft' | 'published' | 'inactive' = 'published') {
  return {
    authoritative: false as const,
    consistency: 'eventual' as const,
    asOf: new Date().toISOString(),
    warnings: [],
    results: [
      {
        entityType: 'product' as const,
        productId,
        tenantId: 'tenant-a',
        slug: 'brake-pad',
        name: 'Brake Pad',
        status,
        categoryIds: [],
        score: 1,
        explanation: {
          matchedFields: ['name' as const],
          rankingFactors: ['text_match' as const],
          deterministicTieBreaker: 'product_id' as const,
        },
      },
    ],
    pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
  };
}

describe('SearchService', () => {
  it('validates query and context before any Elasticsearch query', async () => {
    const adapter = { searchProducts: vi.fn() };
    const relevance = {
      effectiveConfigFor: vi.fn().mockResolvedValue({ synonyms: [], fieldWeights: {} }),
    };
    const service = new SearchService(adapter as never, relevance as never, new MetricsHooks());
    await expect(
      service.searchProducts({ query: '' }, { scope: 'customer', actorId: 'anonymous' }),
    ).rejects.toThrow();
    expect(adapter.searchProducts).not.toHaveBeenCalled();
    expect(relevance.effectiveConfigFor).not.toHaveBeenCalled();
  });

  it('passes validated tenant context and governed relevance to the search port', async () => {
    const adapter = { searchProducts: vi.fn().mockResolvedValue(envelope('draft')) };
    const relevance = {
      effectiveConfigFor: vi.fn().mockResolvedValue({
        synonyms: [{ key: 'brakes', terms: ['brake', 'braking'] }],
        fieldWeights: { name: 4 },
      }),
    };
    const service = new SearchService(adapter as never, relevance as never, new MetricsHooks());
    const result = await AuthContextManager.withContext(
      {
        accountId: 'actor-one',
        identityId: 'identity-one',
        scope: 'tenant',
        tenantId: 'tenant-a',
      },
      async () =>
        await service.searchProducts(
          { query: 'brake', page: 1, limit: 20 },
          { scope: 'tenant', actorId: 'actor-one', tenantId: 'tenant-a' },
        ),
    );
    expect(result.results).toHaveLength(1);
    expect(adapter.searchProducts).toHaveBeenCalledWith(
      expect.objectContaining({
        context: expect.objectContaining({ scope: 'tenant', tenantId: 'tenant-a' }),
        relevance: {
          synonyms: [{ key: 'brakes', terms: ['brake', 'braking'] }],
          fieldWeights: { name: 4 },
        },
      }),
    );
  });

  it('fails closed instead of leaking unsafe provider results to customers', async () => {
    const adapter = { searchProducts: vi.fn().mockResolvedValue(envelope('draft')) };
    const relevance = {
      effectiveConfigFor: vi.fn().mockResolvedValue({ synonyms: [], fieldWeights: {} }),
    };
    const service = new SearchService(adapter as never, relevance as never, new MetricsHooks());
    await expect(
      service.searchProducts({ query: 'brake' }, { scope: 'customer', actorId: 'anonymous' }),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('rejects non-neutral persisted ranking weights before querying the provider', async () => {
    const adapter = { searchProducts: vi.fn() };
    const relevance = {
      effectiveConfigFor: vi
        .fn()
        .mockResolvedValue({ synonyms: [], fieldWeights: { pricing: 10 } }),
    };
    const service = new SearchService(adapter as never, relevance as never, new MetricsHooks());
    await expect(
      service.searchProducts({ query: 'brake' }, { scope: 'customer', actorId: 'anonymous' }),
    ).rejects.toThrow('not approved');
    expect(adapter.searchProducts).not.toHaveBeenCalled();
  });

  it('degrades search availability without turning provider failure into domain truth', async () => {
    const adapter = { searchProducts: vi.fn().mockRejectedValue(new Error('connection refused')) };
    const relevance = {
      effectiveConfigFor: vi.fn().mockResolvedValue({ synonyms: [], fieldWeights: {} }),
    };
    const service = new SearchService(adapter as never, relevance as never, new MetricsHooks());
    await expect(
      service.searchProducts({ query: 'brake' }, { scope: 'customer', actorId: 'anonymous' }),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('establishes the bounded public-read context only for anonymous customer search', async () => {
    let observedContext: unknown;
    const adapter = {
      searchProducts: vi.fn().mockImplementation(async () => {
        observedContext = AuthContextManager.getContext();
        return envelope('published');
      }),
    };
    const relevance = {
      effectiveConfigFor: vi.fn().mockResolvedValue({ synonyms: [], fieldWeights: {} }),
    };
    const service = new SearchService(adapter as never, relevance as never, new MetricsHooks());

    await service.searchProducts({ query: 'brake' }, { scope: 'customer', actorId: 'anonymous' });

    expect(observedContext).toEqual({ isPublicRead: true });
    expect(AuthContextManager.getContext()).toBeUndefined();
  });

  it('preserves an existing authenticated ALS context instead of overwriting it', async () => {
    const authenticated = {
      accountId: 'account-one',
      identityId: 'identity-one',
      scope: 'tenant',
      tenantId: 'tenant-a',
    };
    let observedContext: unknown;
    const adapter = {
      searchProducts: vi.fn().mockImplementation(async () => {
        observedContext = AuthContextManager.getContext();
        return envelope('draft');
      }),
    };
    const relevance = {
      effectiveConfigFor: vi.fn().mockResolvedValue({ synonyms: [], fieldWeights: {} }),
    };
    const service = new SearchService(adapter as never, relevance as never, new MetricsHooks());

    await AuthContextManager.withContext(authenticated, async () => {
      await service.searchProducts(
        { query: 'brake' },
        { scope: 'tenant', actorId: 'account-one', tenantId: 'tenant-a' },
      );
    });

    expect(observedContext).toEqual(authenticated);
  });

  it.each(['tenant', 'platform'] as const)(
    'fails closed before the provider when %s search lacks its required ALS context',
    async (scope) => {
      const adapter = { searchProducts: vi.fn() };
      const relevance = {
        effectiveConfigFor: vi.fn().mockResolvedValue({ synonyms: [], fieldWeights: {} }),
      };
      const service = new SearchService(adapter as never, relevance as never, new MetricsHooks());

      await expect(
        service.searchProducts(
          { query: 'brake' },
          scope === 'tenant'
            ? { scope, actorId: 'actor-one', tenantId: 'tenant-a' }
            : { scope, actorId: 'actor-one' },
        ),
      ).rejects.toThrow(ServiceUnavailableException);
      expect(adapter.searchProducts).not.toHaveBeenCalled();
    },
  );

  it('does not install public-read fallback for an authenticated customer missing ALS context', async () => {
    const adapter = { searchProducts: vi.fn() };
    const relevance = {
      effectiveConfigFor: vi.fn().mockResolvedValue({ synonyms: [], fieldWeights: {} }),
    };
    const service = new SearchService(adapter as never, relevance as never, new MetricsHooks());

    await expect(
      service.searchProducts({ query: 'brake' }, { scope: 'customer', actorId: 'customer-one' }),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(adapter.searchProducts).not.toHaveBeenCalled();
  });

  it('logs the retained original provider failure once with provider diagnostics', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const adapter = {
      searchProducts: vi
        .fn()
        .mockRejectedValue(new Error('sensitive brake query connection failed')),
    };
    const relevance = {
      effectiveConfigFor: vi.fn().mockResolvedValue({ synonyms: [], fieldWeights: {} }),
    };
    const service = new SearchService(
      adapter as never,
      relevance as never,
      new MetricsHooks(),
      'postgres',
    );

    await expect(
      runWithRequestContext(
        { correlationId: 'corr-search-test', actor: { kind: 'anonymous', scope: 'customer' } },
        async () =>
          await service.searchProducts(
            { query: 'brake' },
            { scope: 'customer', actorId: 'anonymous' },
          ),
      ),
    ).rejects.toThrow(ServiceUnavailableException);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      'Search provider execution failed',
      expect.objectContaining({
        provider: 'postgres',
        correlationId: 'corr-search-test',
        errorName: 'Error',
        errorMessage: expect.not.stringContaining('brake'),
      }),
    );
    warn.mockRestore();
  });

  it('prefers structured provider error codes over arbitrary provider message text', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const failure = Object.assign(new Error('password=secret brake query failed'), {
      code: '28P01',
    });
    const adapter = { searchProducts: vi.fn().mockRejectedValue(failure) };
    const relevance = {
      effectiveConfigFor: vi.fn().mockResolvedValue({ synonyms: [], fieldWeights: {} }),
    };
    const service = new SearchService(
      adapter as never,
      relevance as never,
      new MetricsHooks(),
      'postgres',
    );

    await expect(
      service.searchProducts({ query: 'brake' }, { scope: 'customer', actorId: 'anonymous' }),
    ).rejects.toThrow(ServiceUnavailableException);

    expect(warn).toHaveBeenCalledWith(
      'Search provider execution failed',
      expect.objectContaining({
        provider: 'postgres',
        errorCode: '28P01',
        errorMessage: undefined,
      }),
    );
    warn.mockRestore();
  });

  it('redacts credentials, tokens, emails, identifiers, and search input in unstructured diagnostics', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const identifier = '01J9Z7E3X0V1C2B3N4M5A6S7D8';
    const failure = new Error(
      `brake postgres://user:secret@db.internal:5432/x password=secret Bearer abc123 customer@example.com ${identifier}`,
    );
    const adapter = { searchProducts: vi.fn().mockRejectedValue(failure) };
    const relevance = {
      effectiveConfigFor: vi.fn().mockResolvedValue({ synonyms: [], fieldWeights: {} }),
    };
    const service = new SearchService(
      adapter as never,
      relevance as never,
      new MetricsHooks(),
      'postgres',
    );

    await expect(
      service.searchProducts({ query: 'brake' }, { scope: 'customer', actorId: 'anonymous' }),
    ).rejects.toThrow(ServiceUnavailableException);

    const payload = warn.mock.calls[0]?.[1] as Record<string, unknown>;
    const message = String(payload.errorMessage);
    expect(message).not.toContain('brake');
    expect(message).not.toContain('secret');
    expect(message).not.toContain('abc123');
    expect(message).not.toContain('customer@example.com');
    expect(message).not.toContain(identifier);
    expect(message).toContain('[redacted-search-input]');
    expect(message).toContain('postgres://[redacted]@');
    expect(message).toContain('password=[redacted]');
    expect(message).toContain('Bearer [redacted]');
    expect(message).toContain('[redacted-email]');
    expect(message).toContain('[redacted-id]');
    warn.mockRestore();
  });
});
