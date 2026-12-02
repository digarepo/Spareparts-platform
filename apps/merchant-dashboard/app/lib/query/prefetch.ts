import type { QueryExecuteOptions, QueryClient } from '@tanstack/react-query';
import type { ClientLoaderFunctionArgs } from 'react-router';

import { ApiError, ContractValidationError } from '../api';
import { getMerchantQueryClient } from './query-client';

export type MerchantPrefetchQuery = QueryExecuteOptions;

export interface MerchantRoutePrefetchPlan {
  blocking?: readonly MerchantPrefetchQuery[];
  warmup?: readonly MerchantPrefetchQuery[];
}

export class MerchantRouteLoadError extends Error {
  readonly status?: number;
  readonly code: string;
  readonly correlationId?: string;

  constructor(init: { status?: number; code: string; correlationId?: string }) {
    super('Merchant data could not be loaded safely.');
    this.name = 'MerchantRouteLoadError';
    this.status = init.status;
    this.code = init.code;
    this.correlationId = init.correlationId;
  }
}

export function toMerchantRouteLoadError(error: unknown): MerchantRouteLoadError {
  if (error instanceof MerchantRouteLoadError) return error;

  if (error instanceof ApiError) {
    return new MerchantRouteLoadError({
      status: error.status,
      code: error.code,
      correlationId: error.correlationId,
    });
  }

  if (error instanceof ContractValidationError) {
    return new MerchantRouteLoadError({
      code: 'CONTRACT_VALIDATION_FAILED',
      correlationId: error.correlationId,
    });
  }

  return new MerchantRouteLoadError({ code: 'UNKNOWN_ROUTE_LOAD_FAILURE' });
}

export async function runMerchantRoutePrefetch(
  plan: MerchantRoutePrefetchPlan,
  client: QueryClient = getMerchantQueryClient(),
): Promise<void> {
  const warmupRequests = (plan.warmup ?? []).map((query) =>
    client
      .query(query)
      .then(() => undefined)
      .catch(() => undefined),
  );

  try {
    await Promise.all([
      ...warmupRequests,
      ...(plan.blocking ?? []).map((query) => client.query(query).then(() => undefined)),
    ]);
  } catch (error) {
    throw toMerchantRouteLoadError(error);
  }
}

export function createMerchantPrefetchLoader(
  createPlan: (args: ClientLoaderFunctionArgs) => MerchantRoutePrefetchPlan,
  client: QueryClient = getMerchantQueryClient(),
): (args: ClientLoaderFunctionArgs) => Promise<null> {
  return async (args) => {
    await runMerchantRoutePrefetch(createPlan(args), client);
    return null;
  };
}
