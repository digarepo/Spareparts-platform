import { describe, expect, it } from 'vitest';

import { ApiError, ContractValidationError } from '../api/errors';
import { evaluateAdminDataDegradation } from './degraded-data';

describe('evaluateAdminDataDegradation', () => {
  it('allows explicitly labeled stale data only for outages with previously verified data', () => {
    const error = new ApiError({ status: 503, code: 'HTTP_503', message: 'hidden' });

    expect(evaluateAdminDataDegradation(error, true)).toMatchObject({
      mode: 'stale',
      view: { kind: 'server' },
    });
  });

  it('uses an unavailable state for outages without verified data', () => {
    const error = new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'hidden' });

    expect(evaluateAdminDataDegradation(error, false)).toMatchObject({
      mode: 'unavailable',
      view: { kind: 'network' },
    });
  });

  it('never degrades to stale data for auth or permission failures', () => {
    const unauthorized = new ApiError({ status: 401, code: 'HTTP_401', message: 'hidden' });
    const forbidden = new ApiError({ status: 403, code: 'HTTP_403', message: 'hidden' });

    expect(evaluateAdminDataDegradation(unauthorized, true).mode).toBe('hidden');
    expect(evaluateAdminDataDegradation(forbidden, true).mode).toBe('hidden');
  });

  it('fails closed for contract mismatches and unknown errors', () => {
    expect(evaluateAdminDataDegradation(new ContractValidationError('hidden'), true).mode).toBe(
      'hidden',
    );
    expect(evaluateAdminDataDegradation(new Error('programming failure'), true).mode).toBe(
      'hidden',
    );
  });
});
