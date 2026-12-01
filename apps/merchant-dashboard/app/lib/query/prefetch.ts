import type { QueryExecuteOptions, QueryClient } from '@tanstack/react-query';
import type { ClientLoaderFunctionArgs } from 'react-router';

import { ApiError, ContractValidationError } from '../api';
import { getAdminQueryClient } from './query-client';

export type AdminPrefetchQuery = QueryExecuteOptions;

export interface AdminRoutePrefetchPlan {
  blocking?: readonly AdminPrefetchQuery[];
  warmup?: readonly AdminPrefetchQuery[];
}

export class AdminRouteLoadError extends Error {
  readonly status?: number;
  readonly code: string;
  readonly correlationId?: string;

  constructor(init: { status?: number; code: string; correlationId?: string }) {
    super('Administrative data could not be loaded safely.');
    this.name = 'AdminRouteLoadError';
    this.status = init.status;
    this.code = init.code;
    this.correlationId = init.correlationId;
  }
}

export function toAdminRouteLoadError(error: unknown): AdminRouteLoadError {
  if (error instanceof AdminRouteLoadError) return error;

  if (error instanceof ApiError) {
    return new AdminRouteLoadError({
      status: error.status,
      code: error.code,
      correlationId: error.correlationId,
    });
  }

  if (error instanceof ContractValidationError) {
    return new AdminRouteLoadError({
      code: 'CONTRACT_VALIDATION_FAILED',
      correlationId: error.correlationId,
    });
  }

  return new AdminRouteLoadError({ code: 'UNKNOWN_ROUTE_LOAD_FAILURE' });
}

export async function runAdminRoutePrefetch(
  plan: AdminRoutePrefetchPlan,
  client: QueryClient = getAdminQueryClient(),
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
    throw toAdminRouteLoadError(error);
  }
}

export function createAdminPrefetchLoader(
  createPlan: (args: ClientLoaderFunctionArgs) => AdminRoutePrefetchPlan,
  client: QueryClient = getAdminQueryClient(),
): (args: ClientLoaderFunctionArgs) => Promise<null> {
  return async (args) => {
    await runAdminRoutePrefetch(createPlan(args), client);
    return null;
  };
}
