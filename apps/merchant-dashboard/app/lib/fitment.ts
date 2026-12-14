/**
 * Merchant fitment query composition backed by the canonical fitment API (Domain AO).
 *
 * @remarks
 * - **Scope:** merchant-dashboard product fitment declaration surfaces.
 * - **Authority:** validated `/catalog/products/:id/fitment` and
 *   `/catalog/fitment/vehicles` responses; vehicle reference rows are shared
 *   platform data, never merchant-created.
 * - **Invariants:** mutations end in audit receipts; conflicts are surfaced,
 *   never silently resolved; unconfirmed absence is never presented as
 *   incompatibility.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  FitmentEdgeDeclareRequestSchema,
  PartNumberDeclareRequestSchema,
  TenantFitmentEdgeListResponseSchema,
  PartNumberListResponseSchema,
  VehicleListResponseSchema,
  type FitmentEdgeDeclareRequest,
  type PartNumberDeclareRequest,
} from '@spareparts/contracts/fitment';

import { apiClient } from './api';
import { merchantQueryKeys } from './query/keys';
import { MERCHANT_QUERY_STALE_TIME } from './query/query-client';

export type {
  FitmentEdge,
  FitmentConflict,
  FitmentEdgeKind,
  TenantFitmentEdgeListResponse,
} from '@spareparts/contracts/fitment';
export type { PartNumber, PartNumberKind } from '@spareparts/contracts/fitment';
export type { Vehicle } from '@spareparts/contracts/fitment';

const EdgeMutationResponseSchema = z.object({
  edge: z.unknown().nullable(),
  auditReference: z.string().min(1),
  correlationReference: z.string().min(1),
});

const PartNumberMutationResponseSchema = z.object({
  partNumber: z.unknown().nullable(),
  auditReference: z.string().min(1),
  correlationReference: z.string().min(1),
});

/** Formats a vehicle reference row for selectors and edge rows. */
export function formatVehicleLabel(vehicle: {
  make: string;
  model: string;
  generation: string;
  yearStart: number;
  yearEnd: number;
  marketVariant: string;
}): string {
  const years =
    vehicle.yearEnd >= 2100
      ? `${vehicle.yearStart} to present`
      : `${vehicle.yearStart} to ${vehicle.yearEnd}`;
  const generation = vehicle.generation ? ` ${vehicle.generation}` : '';
  const market = vehicle.marketVariant ? ` (${vehicle.marketVariant})` : '';
  return `${vehicle.make} ${vehicle.model}${generation}, ${years}${market}`;
}

export interface MerchantVehicleSearchFilters {
  make?: string;
  model?: string;
}

/** Creates query options for the shared vehicle reference typeahead. */
export function merchantVehicleSearchQueryOptions(filters: MerchantVehicleSearchFilters) {
  return {
    queryKey: merchantQueryKeys.fitmentVehicles(filters as Record<string, unknown>),
    queryFn: async () => {
      const params = new URLSearchParams();
      if (filters.make) params.set('make', filters.make);
      if (filters.model) params.set('model', filters.model);
      params.set('limit', '20');
      const response = await apiClient.get(`/catalog/fitment/vehicles?${params.toString()}`, {
        schema: VehicleListResponseSchema,
        auth: 'required',
      });
      return response.vehicles;
    },
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

/** Subscribes to the shared vehicle reference search. */
export function useMerchantVehicleSearchQuery(
  filters: MerchantVehicleSearchFilters,
  enabled: boolean,
) {
  return useQuery({ ...merchantVehicleSearchQueryOptions(filters), enabled });
}

/** Creates query options for one product's declared fitment edges and conflicts. */
export function merchantProductFitmentQueryOptions(productId: string) {
  return {
    queryKey: merchantQueryKeys.productFitment(productId),
    queryFn: async () =>
      await apiClient.get(`/catalog/products/${encodeURIComponent(productId)}/fitment`, {
        schema: TenantFitmentEdgeListResponseSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

/** Subscribes to one product's declared fitment edges. */
export function useMerchantProductFitmentQuery(productId: string) {
  return useQuery(merchantProductFitmentQueryOptions(productId));
}

/** Creates query options for one product's part numbers. */
export function merchantProductPartNumbersQueryOptions(productId: string) {
  return {
    queryKey: merchantQueryKeys.productPartNumbers(productId),
    queryFn: async () =>
      await apiClient.get(`/catalog/products/${encodeURIComponent(productId)}/part-numbers`, {
        schema: PartNumberListResponseSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

/** Subscribes to one product's part numbers. */
export function useMerchantProductPartNumbersQuery(productId: string) {
  return useQuery(merchantProductPartNumbersQueryOptions(productId));
}

async function invalidateFitmentQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  productId: string,
) {
  await queryClient.invalidateQueries({ queryKey: merchantQueryKeys.productFitment(productId) });
  await queryClient.invalidateQueries({
    queryKey: merchantQueryKeys.productPartNumbers(productId),
  });
}

/** Declares a fitment edge for one product. */
export function useMerchantFitmentDeclareMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: FitmentEdgeDeclareRequest) => {
      const parsed = FitmentEdgeDeclareRequestSchema.parse(input);
      return await apiClient.post(
        `/catalog/products/${encodeURIComponent(productId)}/fitment`,
        parsed,
        { schema: EdgeMutationResponseSchema, auth: 'required' },
      );
    },
    onSuccess: async () => {
      await invalidateFitmentQueries(queryClient, productId);
    },
  });
}

/** Retracts a declared fitment edge. */
export function useMerchantFitmentRetractMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (edgeId: string) => {
      const result = await apiClient.delete(
        `/catalog/products/${encodeURIComponent(productId)}/fitment/${encodeURIComponent(edgeId)}`,
        { schema: EdgeMutationResponseSchema, auth: 'required' },
      );
      if (!result) throw new Error('Fitment retraction returned no audit receipt.');
      return result;
    },
    onSuccess: async () => {
      await invalidateFitmentQueries(queryClient, productId);
    },
  });
}

/** Declares a part number for one product. */
export function useMerchantPartNumberDeclareMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: PartNumberDeclareRequest) => {
      const parsed = PartNumberDeclareRequestSchema.parse(input);
      return await apiClient.post(
        `/catalog/products/${encodeURIComponent(productId)}/part-numbers`,
        parsed,
        { schema: PartNumberMutationResponseSchema, auth: 'required' },
      );
    },
    onSuccess: async () => {
      await invalidateFitmentQueries(queryClient, productId);
    },
  });
}

/** Removes a part number declaration. */
export function useMerchantPartNumberRemoveMutation(productId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (partNumberId: string) => {
      const result = await apiClient.delete(
        `/catalog/products/${encodeURIComponent(productId)}/part-numbers/${encodeURIComponent(partNumberId)}`,
        { schema: PartNumberMutationResponseSchema, auth: 'required' },
      );
      if (!result) throw new Error('Part-number removal returned no audit receipt.');
      return result;
    },
    onSuccess: async () => {
      await invalidateFitmentQueries(queryClient, productId);
    },
  });
}
