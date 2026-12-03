// @vitest-environment jsdom

import { useQuery } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import { ApiError, ContractValidationError } from '../api';
import { merchantQueryKeys } from './keys';
import {
  MERCHANT_QUERY_STALE_TIME,
  MerchantQueryProvider,
  createMerchantQueryClient,
  shouldRetryMerchantQuery,
} from './query-client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = '';
});

describe('createMerchantQueryClient', () => {
  it('uses conservative admin query defaults', () => {
    const client = createMerchantQueryClient();
    const options = client.getDefaultOptions();

    expect(options.queries?.staleTime).toBe(0);
    expect(options.queries?.gcTime).toBe(5 * 60_000);
    expect(options.queries?.refetchOnWindowFocus).toBe(false);
    expect(options.queries?.refetchOnReconnect).toBe(true);
    expect(options.queries?.retry).toBe(shouldRetryMerchantQuery);
    expect(options.mutations?.retry).toBe(0);
  });

  it('does not retry deterministic client, auth, or contract failures', () => {
    const forbidden = new ApiError({ status: 403, code: 'FORBIDDEN', message: 'Forbidden' });
    const missingToken = new ApiError({
      status: 0,
      code: 'AUTH_TOKEN_MISSING',
      message: 'Missing',
    });
    const contractError = new ContractValidationError('Invalid shape');

    expect(shouldRetryMerchantQuery(0, forbidden)).toBe(false);
    expect(shouldRetryMerchantQuery(0, missingToken)).toBe(false);
    expect(shouldRetryMerchantQuery(0, contractError)).toBe(false);
  });

  it('allows at most one retry for transient server or network failures', () => {
    const serverError = new ApiError({ status: 503, code: 'HTTP_503', message: 'Unavailable' });
    const networkError = new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'Offline' });

    expect(shouldRetryMerchantQuery(0, serverError)).toBe(true);
    expect(shouldRetryMerchantQuery(1, serverError)).toBe(false);
    expect(shouldRetryMerchantQuery(0, networkError)).toBe(true);
    expect(shouldRetryMerchantQuery(1, networkError)).toBe(false);
  });

  it('executes and deduplicates concurrent queries on the created client', async () => {
    const client = createMerchantQueryClient();
    let executions = 0;
    const options = {
      queryKey: merchantQueryKeys.dashboard(),
      queryFn: async () => {
        executions += 1;
        return { status: 'ok' };
      },
    };

    await expect(
      Promise.all([client.fetchQuery(options), client.fetchQuery(options)]),
    ).resolves.toEqual([{ status: 'ok' }, { status: 'ok' }]);
    expect(executions).toBe(1);
  });
});

describe('MerchantQueryProvider', () => {
  it('provides a working query client to descendant queries', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    function Probe() {
      const query = useQuery({
        queryKey: merchantQueryKeys.dashboard(),
        staleTime: MERCHANT_QUERY_STALE_TIME.systemHealth,
        queryFn: () => ({ status: 'ok' }),
        initialData: { status: 'ok' },
      });
      return <span>{query.data?.status ?? query.status}</span>;
    }

    act(() => {
      root.render(
        <MerchantQueryProvider>
          <Probe />
        </MerchantQueryProvider>,
      );
    });

    expect(container.textContent).toBe('ok');

    await act(async () => {
      root.unmount();
    });
  });
});
