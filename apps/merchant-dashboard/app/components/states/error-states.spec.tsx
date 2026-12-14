import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ApiError, ContractValidationError } from '@/lib/api/errors';
import { evaluateAdminDataDegradation } from '@/lib/errors/degraded-data';
import { MerchantDataDegradedBanner } from './merchant-data-degraded-banner';
import { AppErrorState } from './app-error-state';
import { DegradedDataBanner } from './degraded-data-banner';

describe('admin error state components', () => {
  it('renders a safe unauthenticated state for 401 responses', () => {
    const html = renderToStaticMarkup(
      <AppErrorState
        error={
          new ApiError({
            status: 401,
            code: 'HTTP_401',
            message: 'backend credential detail must not render',
            correlationId: 'corr-401',
            details: { token: 'must-not-render' },
          })
        }
      />,
    );

    expect(html).toContain('Sign-in required');
    expect(html).toContain('corr-401');
    expect(html).not.toContain('backend credential detail');
    expect(html).not.toContain('must-not-render');
  });

  it('renders a safe forbidden state for 403 responses', () => {
    const html = renderToStaticMarkup(
      <AppErrorState
        error={
          new ApiError({
            status: 403,
            code: 'HTTP_403',
            message: 'sensitive authorization internals',
          })
        }
      />,
    );

    expect(html).toContain('Access not permitted');
    expect(html).not.toContain('sensitive authorization internals');
  });

  it('renders unavailable services as explicit degraded states', () => {
    const html = renderToStaticMarkup(
      <AppErrorState
        error={new ApiError({ status: 503, code: 'HTTP_503', message: 'database secret detail' })}
      />,
    );

    expect(html).toContain('Service temporarily unavailable');
    expect(html).not.toContain('database secret detail');
  });

  it('does not silently accept invalid contracts or leak response payloads', () => {
    const html = renderToStaticMarkup(
      <AppErrorState error={new ContractValidationError('raw payload secret', 'corr-contract')} />,
    );

    expect(html).toContain('Data unavailable');
    expect(html).toContain('Unverified information is not shown');
    expect(html).toContain('corr-contract');
    expect(html).not.toContain('raw payload secret');
  });

  it('renders a retryable stale-data banner for server degradation', () => {
    const error = new ApiError({
      status: 503,
      code: 'HTTP_503',
      message: 'sensitive outage internals',
      correlationId: 'corr-degraded',
    });
    const degradation = evaluateAdminDataDegradation(error, true);
    const html = renderToStaticMarkup(
      <MerchantDataDegradedBanner
        degradation={degradation}
        dataUpdatedAt={Date.parse('2026-11-28T12:00:00.000Z')}
        onRetry={() => undefined}
      />,
    );

    expect(html).toContain('Showing stale data');
    expect(html).toContain('explicit stale-data warning');
    expect(html).toContain('corr-degraded');
    expect(html).toContain('28 Nov 2026, 15:00:00 EAT');
    expect(html).toContain('dateTime="2026-11-28T12:00:00.000Z"');
    expect(html).toContain('Retry');
    expect(html).not.toContain('sensitive outage internals');
  });

  it('does not render a degraded banner when auth failures must hide data', () => {
    const error = new ApiError({ status: 401, code: 'HTTP_401', message: 'hidden' });
    const degradation = evaluateAdminDataDegradation(error, true);

    expect(renderToStaticMarkup(<MerchantDataDegradedBanner degradation={degradation} />)).toBe('');
  });

  it('announces degraded and stale data without relying on color alone', () => {
    const html = renderToStaticMarkup(
      <DegradedDataBanner
        kind="stale"
        description="The latest refresh failed, so this information may not reflect current platform state."
        staleAt="2026-11-28T12:00:00.000Z"
        staleLabel="28 Nov 2026, 12:00"
        correlationId="corr-stale"
      />,
    );

    expect(html).toContain('role="status"');
    expect(html).toContain('Showing stale data');
    expect(html).toContain('Last updated');
    expect(html).toContain('corr-stale');
    expect(html).toContain('svg');
  });
});
