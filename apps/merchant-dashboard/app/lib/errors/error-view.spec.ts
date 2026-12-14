import { describe, expect, it } from 'vitest';

import { ApiError, ContractValidationError } from '../api/errors';
import { MerchantRouteLoadError } from '../query/prefetch';
import { describeAdminError } from './error-view';

describe('describeAdminError', () => {
  it('maps unauthorized and forbidden failures to explicit access states', () => {
    expect(
      describeAdminError(new ApiError({ status: 401, code: 'HTTP_401', message: 'secret' })),
    ).toMatchObject({ kind: 'unauthenticated', retryable: false });
    expect(
      describeAdminError(new ApiError({ status: 403, code: 'HTTP_403', message: 'secret' })),
    ).toMatchObject({ kind: 'forbidden', retryable: false });
  });

  it('treats a missing access token as unauthenticated rather than an outage', () => {
    expect(
      describeAdminError(
        new ApiError({ status: 0, code: 'AUTH_TOKEN_MISSING', message: 'missing token' }),
      ),
    ).toMatchObject({ kind: 'unauthenticated', retryable: false });
  });

  it('maps network and server outages to retryable degraded states', () => {
    expect(
      describeAdminError(new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'offline' })),
    ).toMatchObject({ kind: 'network', retryable: true });
    expect(
      describeAdminError(new ApiError({ status: 503, code: 'HTTP_503', message: 'down' })),
    ).toMatchObject({ kind: 'server', retryable: true });
  });

  it('maps contract failures without exposing backend details', () => {
    const view = describeAdminError(new ContractValidationError('sensitive shape', 'corr-1'));

    expect(view).toMatchObject({
      kind: 'contract',
      code: 'CONTRACT_VALIDATION_FAILED',
      correlationId: 'corr-1',
      retryable: false,
    });
    expect(JSON.stringify(view)).not.toContain('sensitive shape');
  });

  it('maps React Router error responses without exposing response data', () => {
    const routeError = {
      status: 404,
      statusText: 'Not Found',
      internal: true,
      data: { sensitive: 'route payload' },
    };

    const view = describeAdminError(routeError);

    expect(view).toMatchObject({ kind: 'not-found', status: 404 });
    expect(JSON.stringify(view)).not.toContain('route payload');
  });

  it('preserves safe metadata from normalized route load errors', () => {
    const view = describeAdminError(
      new MerchantRouteLoadError({ status: 403, code: 'HTTP_403', correlationId: 'corr-route' }),
    );

    expect(view).toMatchObject({
      kind: 'forbidden',
      status: 403,
      code: 'HTTP_403',
      correlationId: 'corr-route',
    });
  });
});
