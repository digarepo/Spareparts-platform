import type { ClientLoaderFunction, ClientLoaderFunctionArgs } from 'react-router';
import { describe, expect, it } from 'vitest';

import { z } from 'zod';

import { apiClient, ApiError, ContractValidationError } from '../api';
import { merchantQueryKeys } from './keys';
import {
  MerchantRouteLoadError,
  createMerchantPrefetchLoader,
  runMerchantRoutePrefetch,
  toMerchantRouteLoadError,
} from './prefetch';
import { createMerchantQueryClient, getMerchantQueryClient } from './query-client';

describe('getMerchantQueryClient', () => {
  it('reuses one browser query client for route loaders and the React provider', () => {
    expect(getMerchantQueryClient()).toBe(getMerchantQueryClient());
  });
});

describe('runMerchantRoutePrefetch', () => {
  it('loads blocking queries into the shared cache without returning privileged data', async () => {
    const client = createMerchantQueryClient();
    const queryKey = [...merchantQueryKeys.dashboard(), 'blocking-test'] as const;

    const result = await runMerchantRoutePrefetch(
      {
        blocking: [
          {
            queryKey,
            queryFn: async () => ({ status: 'ok' }),
          },
        ],
      },
      client,
    );

    expect(result).toBeUndefined();
    expect(client.getQueryData(queryKey)).toEqual({ status: 'ok' });
  });

  it('clears the shared query cache when a blocking request cannot authenticate', async () => {
    const client = getMerchantQueryClient();
    const cachedKey = [...merchantQueryKeys.products(), 'prefetch-auth-loss-cache-test'] as const;
    client.setQueryData(cachedKey, { privileged: true });

    await expect(
      runMerchantRoutePrefetch(
        {
          blocking: [
            {
              queryKey: [
                ...merchantQueryKeys.products(),
                'prefetch-auth-loss-request-test',
              ] as const,
              queryFn: () =>
                apiClient.get('/catalog/products', { auth: 'required', schema: z.unknown() }),
              retry: false,
            },
          ],
        },
        client,
      ),
    ).rejects.toMatchObject({ code: 'AUTH_TOKEN_MISSING' });

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(client.getQueryData(cachedKey)).toBeUndefined();
  });

  it('does not fail route loading for non-critical warmup query failures', async () => {
    const client = createMerchantQueryClient();

    await expect(
      runMerchantRoutePrefetch(
        {
          warmup: [
            {
              queryKey: [...merchantQueryKeys.dashboard(), 'warmup-failure-test'] as const,
              queryFn: async () => {
                throw new Error('warmup failed');
              },
              retry: false,
            },
          ],
        },
        client,
      ),
    ).resolves.toBeUndefined();
  });

  it('wraps blocking API failures in a safe route load error', async () => {
    const client = createMerchantQueryClient();
    const backendError = new ApiError({
      status: 503,
      code: 'HTTP_503',
      message: 'sensitive backend detail',
      correlationId: 'corr-prefetch-1',
      details: { secret: 'do-not-expose' },
    });

    let thrown: unknown;
    try {
      await runMerchantRoutePrefetch(
        {
          blocking: [
            {
              queryKey: [...merchantQueryKeys.dashboard(), 'blocking-failure-test'] as const,
              queryFn: async () => {
                throw backendError;
              },
              retry: false,
            },
          ],
        },
        client,
      );
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(MerchantRouteLoadError);
    expect(thrown).toMatchObject({
      message: 'Merchant data could not be loaded safely.',
      status: 503,
      code: 'HTTP_503',
      correlationId: 'corr-prefetch-1',
    });
    expect(JSON.stringify(thrown)).not.toContain('sensitive backend detail');
    expect(JSON.stringify(thrown)).not.toContain('do-not-expose');
  });

  it('maps contract failures to a safe route load error code', () => {
    const error = toMerchantRouteLoadError(
      new ContractValidationError('bad shape', 'corr-contract'),
    );

    expect(error).toMatchObject({
      code: 'CONTRACT_VALIDATION_FAILED',
      correlationId: 'corr-contract',
    });
  });
});

describe('createMerchantPrefetchLoader', () => {
  it('builds a client loader that returns no serialized privileged payload', async () => {
    const client = createMerchantQueryClient();
    const queryKey = [...merchantQueryKeys.dashboard(), 'loader-test'] as const;
    const loader = createMerchantPrefetchLoader(
      ({ request }) => ({
        blocking: [
          {
            queryKey,
            queryFn: async () => ({ path: new URL(request.url).pathname }),
          },
        ],
      }),
      client,
    );
    const args = {
      request: new Request('http://localhost/system/health'),
    } as ClientLoaderFunctionArgs;

    const typedLoader: ClientLoaderFunction = loader;

    await expect(typedLoader(args)).resolves.toBeNull();
    expect(client.getQueryData(queryKey)).toEqual({ path: '/system/health' });
  });
});
