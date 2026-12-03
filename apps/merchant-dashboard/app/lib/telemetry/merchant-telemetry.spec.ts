import { describe, expect, it } from 'vitest';

import {
  logAdminTelemetry,
  sanitizeAdminRoute,
  setAdminTelemetryReporter,
  type MerchantTelemetryEvent,
} from './merchant-telemetry';

describe('admin telemetry', () => {
  it('logs only allowlisted support references and feature identifiers', () => {
    const events: MerchantTelemetryEvent[] = [];
    const restoreReporter = setAdminTelemetryReporter((event) => events.push(event));

    try {
      logAdminTelemetry({
        feature: 'api-client',
        action: 'request-failed',
        route: '/tenants/cm952wx9x0000abcd1234abcd?q=sensitive-query#fragment',
        status: 403,
        correlationId: 'corr-support-1',
        permissionId: 'read:tenants',
        ...({ payload: { secret: 'must-not-log' }, message: 'sensitive backend detail' } as object),
      } as MerchantTelemetryEvent);
    } finally {
      restoreReporter();
    }

    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      feature: 'api-client',
      action: 'request-failed',
      route: '/tenants/:id',
      status: 403,
      correlationId: 'corr-support-1',
      permissionId: 'read:tenants',
    });
    expect(JSON.stringify(events[0])).not.toContain('must-not-log');
    expect(JSON.stringify(events[0])).not.toContain('sensitive backend detail');
    expect(JSON.stringify(events[0])).not.toContain('sensitive-query');
    expect(JSON.stringify(events[0])).not.toContain('fragment');
  });

  it('redacts full-url query data and resource-like identifiers from routes', () => {
    expect(
      sanitizeAdminRoute(
        'https://admin.example.com/audit/550e8400-e29b-41d4-a716-446655440000?actor=sensitive',
      ),
    ).toBe('/audit/:id');
    expect(sanitizeAdminRoute('tenants/cm952wx9x0000abcd1234abcd?filter=sensitive')).toBe(
      '/tenants/:id',
    );
    expect(sanitizeAdminRoute('/search-governance')).toBe('/search-governance');
  });

  it('drops malformed telemetry rather than fabricating identifiers', () => {
    const events: MerchantTelemetryEvent[] = [];
    const restoreReporter = setAdminTelemetryReporter((event) => events.push(event));

    try {
      logAdminTelemetry({ feature: ' ', action: 'request-failed' });
      logAdminTelemetry({ feature: 'api-client', action: ' ' });
    } finally {
      restoreReporter();
    }

    expect(events).toEqual([]);
  });
});
