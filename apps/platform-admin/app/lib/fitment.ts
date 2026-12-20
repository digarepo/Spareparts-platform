/**
 * Data access for the platform vehicle reference governance surface.
 *
 * @remarks
 * - **Scope:** platform-admin fitment reference management.
 * - **Authority:** validated admin fitment API responses (Domain AO).
 * - **Invariants:** mutations always carry a governance reason, responses are
 *   contract-parsed, and no vehicle definition is ever fabricated client-side.
 */

import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import {
  VehicleListResponseSchema,
  VehicleSchema,
  type VehicleListQuery,
} from '@spareparts/contracts/fitment';
import { apiClient } from './api';
import { adminQueryKeys } from './query/keys';

const VehicleMutationResponseSchema = z.object({
  vehicle: VehicleSchema,
  auditReference: z.string().min(1),
  correlationReference: z.string().min(1),
});

export interface VehicleFilters extends Record<string, unknown> {
  make?: string;
  model?: string;
}

export function vehiclesQueryOptions(filters: VehicleFilters) {
  return {
    queryKey: adminQueryKeys.fitmentVehicles(filters),
    queryFn: () => {
      const params = new URLSearchParams();
      if (filters.make?.trim()) params.set('make', filters.make.trim());
      if (filters.model?.trim()) params.set('model', filters.model.trim());
      params.set('limit', '100');
      const suffix = params.size > 0 ? `?${params.toString()}` : '';
      return apiClient.get(`/admin/fitment/vehicles${suffix}`, {
        schema: VehicleListResponseSchema,
        auth: 'required',
      });
    },
    staleTime: 15_000,
  };
}

export function useVehiclesQuery(filters: VehicleFilters, enabled = true) {
  return useQuery({
    ...vehiclesQueryOptions(filters),
    enabled,
  });
}

export function createVehicle(input: unknown) {
  return apiClient.post('/admin/fitment/vehicles', input, {
    schema: VehicleMutationResponseSchema,
    auth: 'required',
  });
}

export function refineVehicle(vehicleId: string, input: unknown) {
  return apiClient.patch(`/admin/fitment/vehicles/${vehicleId}`, input, {
    schema: VehicleMutationResponseSchema,
    auth: 'required',
  });
}

export type { VehicleListQuery };
