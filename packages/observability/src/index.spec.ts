import { describe, expect, it } from 'vitest';
import { BaselineMetrics, formatStructuredLog, safeObserve, structuredLogFields } from './index';

describe('shared observability primitives', () => {
  it('extracts mandatory safe fields without throwing for partial context', () => {
    expect(
      structuredLogFields({
        correlationId: 'request-1',
        tenantId: 'tenant-1',
        actor: { scope: 'tenant', userId: 'user-1' },
      }),
    ).toEqual({
      request_id: 'request-1',
      tenant_id: 'tenant-1',
      scope: 'tenant',
      actor_id: 'user-1',
    });
    expect(structuredLogFields(null)).toEqual({
      request_id: null,
      tenant_id: null,
      scope: null,
      actor_id: null,
    });
  });

  it('contains telemetry failures', () => {
    let captured = false;
    expect(() =>
      safeObserve(
        'test',
        () => {
          throw new Error('failed');
        },
        () => {
          captured = true;
        },
      ),
    ).not.toThrow();
    expect(captured).toBe(true);
  });

  it('formats non-throwing structured JSON with mandatory fields', () => {
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    const line = formatStructuredLog(
      'info',
      'job completed',
      { correlationId: 'request-1', actor: { scope: 'platform', userId: 'user-1' } },
      { circular },
    );
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(parsed['request_id']).toBe('request-1');
    expect(parsed['scope']).toBe('platform');
    expect((parsed['metadata'] as Record<string, unknown>)['circular']).toEqual({
      self: '[circular]',
    });
  });

  it('supports no-op metrics and low-cardinality snapshots', () => {
    const disabled = new BaselineMetrics(false);
    disabled.incrementCounter('http_requests_total');
    expect(disabled.snapshot()).toEqual({ counters: {}, latency: {} });

    const metrics = new BaselineMetrics();
    metrics.incrementCounter('http_requests_total', { status_class: '2xx' });
    metrics.observeLatency('http_request_duration_ms', 10, { status_class: '2xx' });
    metrics.observeLatency('http_request_duration_ms', 30, { status_class: '2xx' });
    expect(metrics.snapshot().counters['http_requests_total{status_class=2xx}']).toBe(1);
    expect(metrics.snapshot().latency['http_request_duration_ms{status_class=2xx}']).toEqual({
      count: 2,
      averageMs: 20,
    });
  });

  it('redacts credential and contact keys at any nesting depth', () => {
    const line = formatStructuredLog('info', 'probe', null, {
      password: 'secret',
      sessionToken: 'tok',
      nested: { authorization: 'Bearer x', recipientPhone: '+251911000000' },
      benign: 'visible',
    });
    const metadata = JSON.parse(line).metadata;
    expect(metadata.password).toBe('[redacted]');
    expect(metadata.sessionToken).toBe('[redacted]');
    expect(metadata.nested.authorization).toBe('[redacted]');
    expect(metadata.nested.recipientPhone).toBe('[redacted]');
    expect(metadata.benign).toBe('visible');
  });
});
