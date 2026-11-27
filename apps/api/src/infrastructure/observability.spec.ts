import { describe, expect, it, vi } from 'vitest';
import { MetricsHooks, safeObserve, structuredLogFields } from './observability';
import { runWithRequestContext } from './request-context';

describe('observability foundation', () => {
  it('returns mandatory safe structured fields from request context', () => {
    runWithRequestContext(
      {
        correlationId: 'corr-1',
        tenantId: 'tenant-1',
        actor: { kind: 'tenant', scope: 'tenant', userId: 'user-1', tenantId: 'tenant-1' },
      },
      () => {
        expect(structuredLogFields()).toEqual({
          request_id: 'corr-1',
          tenant_id: 'tenant-1',
          scope: 'tenant',
          actor_id: 'user-1',
        });
      },
    );
  });

  it('returns null-safe fields outside request scope', () => {
    expect(structuredLogFields()).toEqual({
      request_id: null,
      tenant_id: null,
      scope: null,
      actor_id: null,
    });
  });

  it('contains telemetry failures without affecting control flow', () => {
    expect(() => safeObserve('test', () => undefined)).not.toThrow();
    expect(() =>
      safeObserve('test', () => {
        throw new Error('telemetry broke');
      }),
    ).not.toThrow();
  });

  it('collects low-cardinality counters and latency observations', () => {
    const metrics = new MetricsHooks();
    metrics.incrementCounter('http_requests_total', {
      route_class: 'public_read',
      scope: 'anonymous',
      status_class: '2xx',
    });
    metrics.incrementCounter('http_requests_total', {
      route_class: 'public_read',
      scope: 'anonymous',
      status_class: '2xx',
    });
    metrics.observeLatency('http_request_duration_ms', 10, { status_class: '2xx' });
    metrics.observeLatency('http_request_duration_ms', 30, { status_class: '2xx' });

    const snapshot = metrics.snapshot();
    expect(
      snapshot.counters[
        'http_requests_total{route_class=public_read,scope=anonymous,status_class=2xx}'
      ],
    ).toBe(2);
    expect(snapshot.latency['http_request_duration_ms{status_class=2xx}']).toEqual({
      count: 2,
      averageMs: 20,
    });
  });

  it('rejects invalid metric names and ignores invalid latency values', () => {
    const metrics = new MetricsHooks();
    expect(() => metrics.incrementCounter('HttpRequests')).toThrow('snake case');
    metrics.observeLatency('valid_metric', Number.NaN);
    expect(metrics.snapshot().latency).toEqual({});
  });
});
