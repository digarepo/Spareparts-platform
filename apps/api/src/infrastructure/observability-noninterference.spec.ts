import { describe, expect, it, vi } from 'vitest';

import { MetricsHooks, safeObserve } from './observability';
import { SearchService } from '../modules/search/search.service';
import { ReservationService } from '../modules/inventory/services/commands/reservation.service';
import { BaselineMetrics, formatStructuredLog } from '@spareparts/observability';

/**
 * OBS15-200 — observability non-interference smoke.
 *
 * Proves that telemetry failure, disablement, or misbehavior cannot change
 * business outcomes: only visibility is degraded.
 */

/** A metrics implementation whose every method throws — worst-case exporter failure. */
function sabotagedMetrics(): MetricsHooks {
  return {
    incrementCounter: () => {
      throw new Error('exporter down');
    },
    observeLatency: () => {
      throw new Error('exporter down');
    },
  } as unknown as MetricsHooks;
}

describe('observability non-interference (OBS15-200)', () => {
  it('safeObserve contains telemetry exceptions without propagating them', () => {
    expect(() =>
      safeObserve('probe', () => {
        throw new Error('telemetry exploded');
      }),
    ).not.toThrow();
  });

  it('structured log formatting never throws for hostile metadata', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const line = formatStructuredLog('info', 'probe', null, {
      circular,
      err: new Error('x'),
      bigintish: undefined,
    });
    expect(() => JSON.parse(line)).not.toThrow();
  });

  it('metrics disabled vs enabled produces identical counter-facing behavior at call sites', () => {
    const enabled = new BaselineMetrics(true);
    const disabled = new BaselineMetrics(false);
    enabled.incrementCounter('x', { route_class: 'checkout' });
    disabled.incrementCounter('x', { route_class: 'checkout' });
    // disabled hooks accept the same calls without throwing — callers need no branch
    const enabledKeys = Object.keys(enabled.snapshot().counters);
    expect(enabledKeys.some((key) => key.startsWith('x'))).toBe(true);
    expect(Object.keys(disabled.snapshot().counters)).toHaveLength(0);
  });

  it('search succeeds when the metrics exporter is down', async () => {
    const adapter = {
      searchProducts: vi.fn().mockResolvedValue({
        authoritative: false,
        consistency: 'eventual',
        asOf: new Date().toISOString(),
        warnings: [],
        results: [],
        pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
      }),
    };
    const relevance = {
      effectiveConfigFor: vi.fn().mockResolvedValue({ synonyms: [], fieldWeights: {} }),
    };
    const service = new SearchService(adapter as never, relevance as never, sabotagedMetrics());
    const result = await service.searchProducts(
      { query: 'filter', page: 1, limit: 20 },
      { scope: 'customer', actorId: 'anonymous' },
    );
    expect(result.pagination.total).toBe(0);
    expect(adapter.searchProducts).toHaveBeenCalled();
  });

  it('search failures propagate as business failures even with sabotaged metrics', async () => {
    const adapter = {
      searchProducts: vi.fn().mockRejectedValue(new Error('cluster unreachable')),
    };
    const relevance = {
      effectiveConfigFor: vi.fn().mockResolvedValue({ synonyms: [], fieldWeights: {} }),
    };
    const service = new SearchService(adapter as never, relevance as never, sabotagedMetrics());
    await expect(
      service.searchProducts(
        { query: 'filter', page: 1, limit: 20 },
        { scope: 'customer', actorId: 'anonymous' },
      ),
    ).rejects.toThrow();
  });

  it('inventory reservation rejects insufficient stock identically with sabotaged metrics', async () => {
    const repository = {
      findByTenantAndVariant: vi.fn().mockResolvedValue({
        id: 'inv-1',
        tenantId: 't-1',
        catalogVariantId: 'v-1',
        onHandQuantity: 10,
        reservedQuantity: 9,
        allocatedQuantity: 0,
        isActive: true,
        isSellable: true,
        lowStockThreshold: null,
        location: null,
        source: null,
        unitCost: null,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z'),
      }),
    };
    const service = new ReservationService(repository as never, sabotagedMetrics());
    await expect(
      service.createReservation(
        {
          tenantId: 't-1',
          catalogVariantId: 'v-1',
          quantity: 5,
          purpose: 'checkout',
          metadata: { initiatedBy: 'user-1' },
        } as never,
        { correlationId: 'c', actor: { kind: 'customer', scope: 'customer' } } as never,
      ),
    ).rejects.toThrow(/ufficient|Available/);
  });
});
