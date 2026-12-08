/**
 * Storefront vehicle selection and fitment evaluation (Domain AO).
 *
 * @remarks
 * - **Scope:** buyer vehicle context for fitment display and filtering.
 * - **Authority:** validated public `/catalog/fitment` responses; the
 *   selection itself is buyer-device state, never an account assertion.
 * - **Invariants:** the three evaluation states stay visually and
 *   semantically separate; unconfirmed absence is never presented as
 *   incompatibility; the selection is a hint, not evidence.
 */

import { createContext, useContext } from 'react';
import { queryOptions } from '@tanstack/react-query';
import {
  PublicProductFitmentSchema,
  VehicleListResponseSchema,
  type PublicProductFitment,
  type Vehicle,
} from '@spareparts/contracts/fitment';

import { api } from '../../lib/api';

export type { PublicProductFitment, Vehicle } from '@spareparts/contracts/fitment';

const PUBLIC_OPTS = { actorKind: 'public' as const };

/** Buyer vehicle selection persisted on this device only. */
export interface VehicleSelection {
  vehicleId: string;
  year?: number;
  /** Display snapshot so the selector renders without a lookup. */
  label: string;
}

const STORAGE_KEY = 'spareparts.selected-vehicle';

/** Reads the persisted vehicle selection, discarding malformed entries. */
export function readVehicleSelection(): VehicleSelection | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<VehicleSelection>;
    if (typeof parsed.vehicleId !== 'string' || typeof parsed.label !== 'string') return null;
    return {
      vehicleId: parsed.vehicleId,
      label: parsed.label,
      year: typeof parsed.year === 'number' ? parsed.year : undefined,
    };
  } catch {
    return null;
  }
}

/** Persists or clears the buyer vehicle selection on this device. */
export function writeVehicleSelection(selection: VehicleSelection | null): void {
  if (typeof window === 'undefined') return;
  if (selection === null) {
    window.localStorage.removeItem(STORAGE_KEY);
  } else {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(selection));
  }
}

/** React context for the buyer vehicle selection. */
export interface VehicleSelectionContextValue {
  selection: VehicleSelection | null;
  select: (selection: VehicleSelection) => void;
  clear: () => void;
  /** False until the device-persisted selection hydrates client-side. */
  hydrated: boolean;
}

export const VehicleSelectionContext = createContext<VehicleSelectionContextValue | null>(null);

/** Subscribes to the buyer vehicle selection context. */
export function useVehicleSelection(): VehicleSelectionContextValue {
  const value = useContext(VehicleSelectionContext);
  if (!value) throw new Error('useVehicleSelection requires VehicleSelectionProvider');
  return value;
}

/** Formats a vehicle reference row for buyer-facing display. */
export function formatVehicleLabel(vehicle: Vehicle): string {
  const years =
    vehicle.yearEnd >= 2100
      ? `${vehicle.yearStart}+`
      : `${vehicle.yearStart} to ${vehicle.yearEnd}`;
  const generation = vehicle.generation ? ` ${vehicle.generation}` : '';
  return `${vehicle.make} ${vehicle.model}${generation} (${years})`;
}

/** Creates query options for the shared vehicle reference typeahead. */
export function vehicleSearchQueryOptions(search: string) {
  return queryOptions({
    queryKey: ['storefront', 'fitment', 'vehicles', search] as const,
    queryFn: async (): Promise<Vehicle[]> => {
      const params = new URLSearchParams();
      const trimmed = search.trim();
      if (trimmed) {
        const [first, ...rest] = trimmed.split(/\s+/);
        params.set('make', first ?? '');
        if (rest.length > 0) params.set('model', rest.join(' '));
      }
      params.set('limit', '10');
      const response = await api.get(
        `/catalog/fitment/vehicles?${params.toString()}`,
        PUBLIC_OPTS,
        VehicleListResponseSchema,
      );
      return response.vehicles;
    },
    staleTime: 60_000,
  });
}

/** Creates query options for the three-state evaluation of one product. */
export function productFitmentQueryOptions(productId: string, selection: VehicleSelection | null) {
  return queryOptions({
    queryKey: [
      'storefront',
      'fitment',
      'evaluation',
      productId,
      selection?.vehicleId ?? 'none',
      selection?.year ?? 0,
    ] as const,
    queryFn: async (): Promise<PublicProductFitment> => {
      const params = new URLSearchParams();
      if (selection) {
        params.set('vehicleId', selection.vehicleId);
        if (selection.year !== undefined) params.set('year', String(selection.year));
      }
      return await api.get(
        `/catalog/fitment/products/${encodeURIComponent(productId)}${params.size > 0 ? `?${params.toString()}` : ''}`,
        PUBLIC_OPTS,
        PublicProductFitmentSchema,
      );
    },
    enabled: selection !== null,
    staleTime: 60_000,
  });
}
