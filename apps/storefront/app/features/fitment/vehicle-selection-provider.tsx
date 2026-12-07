/**
 * Buyer vehicle selection provider (Domain AO).
 *
 * @remarks The selection is device-local buyer context hydrated after SSR;
 * it is never an account assertion and never leaves the device except as a
 * read-side evaluation hint.
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import {
  readVehicleSelection,
  writeVehicleSelection,
  VehicleSelectionContext,
  type VehicleSelection,
} from './fitment-api';

/** Provides the device-local vehicle selection to the storefront tree. */
export function VehicleSelectionProvider({ children }: { children: ReactNode }) {
  const [selection, setSelection] = useState<VehicleSelection | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setSelection(readVehicleSelection());
    setHydrated(true);
  }, []);

  const select = useCallback((next: VehicleSelection) => {
    writeVehicleSelection(next);
    setSelection(next);
  }, []);

  const clear = useCallback(() => {
    writeVehicleSelection(null);
    setSelection(null);
  }, []);

  const value = useMemo(
    () => ({ selection, select, clear, hydrated }),
    [selection, select, clear, hydrated],
  );

  return (
    <VehicleSelectionContext.Provider value={value}>{children}</VehicleSelectionContext.Provider>
  );
}
