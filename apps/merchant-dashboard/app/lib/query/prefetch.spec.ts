import type { ClientLoaderFunction, ClientLoaderFunctionArgs } from 'react-router';
import { describe, expect, it } from 'vitest';

import { z } from 'zod';

import { apiClient, ApiError, ContractValidationError } from '../api';
import { adminQueryKeys } from './keys';
import {
  MerchantRouteLoadError,
  createMerchantPrefetchLoader,
  runAdminRoutePrefetch,
  toAdminRouteLoadError,
} from './prefetch';
import { createAdminQueryClient, getAdminQueryClient } from './query-client';

describe('getAdminQueryClient', () => {
  it('reuses one browser query client for route loaders and the React provider', () => {
    expect(getAdminQueryClient()).toBe(getAdminQueryClient());
  });
});

describe('runAdminRoutePrefetch', () => {
  it('loads blocking queries into the shared cache without returning privileged data', async () => {
    const client = createAdminQueryClient();
    const queryKey = [...adminQueryKeys.systemHealth(), 'blocking-test'] as const;

    const result = await runAdminRoutePrefetch(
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
    const client = getAdminQueryClient();
    const cachedKey = [...adminQueryKeys.tenants(), 'prefetch-auth-loss-cache-test'] as const;
    client.setQueryData(cachedKey, { privileged: true });

    await expect(
      runAdminRoutePrefetch(
        {
          blocking: [
            {
              queryKey: [...adminQueryKeys.tenants(), 'prefetch-auth-loss-request-test'] as const,
              queryFn: () => apiClient.get('/tenants', { auth: 'required', schema: z.unknown() }),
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
    const client = createAdminQueryClient();

    await expect(
      runAdminRoutePrefetch(
        {
          warmup: [
            {
              queryKey: [...adminQueryKeys.dashboard(), 'warmup-failure-test'] as const,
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
    const client = createAdminQueryClient();
    const backendError = new ApiError({
      status: 503,
      code: 'HTTP_503',
      message: 'sensitive backend detail',
      correlationId: 'corr-prefetch-1',
      details: { secret: 'do-not-expose' },
    });

    let thrown: unknown;
    try {
      await runAdminRoutePrefetch(
        {
          blocking: [
            {
              queryKey: [...adminQueryKeys.dashboard(), 'blocking-failure-test'] as const,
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
      message: 'Administrative data could not be loaded safely.',
      status: 503,
      code: 'HTTP_503',
      correlationId: 'corr-prefetch-1',
    });
    expect(JSON.stringify(thrown)).not.toContain('sensitive backend detail');
    expect(JSON.stringify(thrown)).not.toContain('do-not-expose');
  });

  it('maps contract failures to a safe route load error code', () => {
    const error = toAdminRouteLoadError(new ContractValidationError('bad shape', 'corr-contract'));

    expect(error).toMatchObject({
      code: 'CONTRACT_VALIDATION_FAILED',
      correlationId: 'corr-contract',
    });
  });
});

describe('createMerchantPrefetchLoader', () => {
  it('builds a client loader that returns no serialized privileged payload', async () => {
    const client = createAdminQueryClient();
    const queryKey = [...adminQueryKeys.systemHealth(), 'loader-test'] as const;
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
