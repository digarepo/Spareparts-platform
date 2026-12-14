import { MetricsHooks } from '../../../infrastructure/observability';
import { describe, expect, it, vi } from 'vitest';
import { ServiceUnavailableException } from '@nestjs/common';
import { SearchService } from '../search.service';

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
    const result = await service.searchProducts(
      { query: 'brake', page: 1, limit: 20 },
      { scope: 'tenant', actorId: 'actor-one', tenantId: 'tenant-a' },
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
});
