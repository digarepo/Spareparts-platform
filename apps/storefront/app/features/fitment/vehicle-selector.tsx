/**
 * Vehicle selector control for the storefront header (Domain AO).
 *
 * @remarks Buyers pick a shared vehicle definition plus optional year. The
 * selection is a device-local hint for fitment display and filtering; it
 * never asserts account data and never gates purchasing.
 */

import { useState } from 'react';
import { CarFront, Check, X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';

import { Button } from '@spareparts/ui/components/ui/button';
import { Input } from '@spareparts/ui/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@spareparts/ui/components/ui/popover';
import { Field, FieldLabel } from '@spareparts/ui/components/ui/field';

import {
  formatVehicleLabel,
  useVehicleSelection,
  vehicleSearchQueryOptions,
  type Vehicle,
} from './fitment-api';

/** Renders the header vehicle selector trigger and selection dialog. */
export function VehicleSelector() {
  const { selection, select, clear, hydrated } = useVehicleSelection();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Vehicle | null>(null);
  const [yearInput, setYearInput] = useState('');

  const searchQuery = useQuery({ ...vehicleSearchQueryOptions(search), enabled: open });
  const results = searchQuery.data ?? [];

  const yearValue = yearInput.trim() ? Number.parseInt(yearInput.trim(), 10) : undefined;
  const yearValid =
    yearValue === undefined ||
    (Number.isInteger(yearValue) && yearValue >= 1900 && yearValue <= 2100);

  function close() {
    setOpen(false);
    setSearch('');
    setPicked(null);
    setYearInput('');
  }

  function confirm() {
    if (!picked || !yearValid) return;
    select({
      vehicleId: picked.id,
      label: formatVehicleLabel(picked) + (yearValue ? `, ${yearValue}` : ''),
      year: yearValue,
    });
    close();
  }

  return (
    <>
      <Popover open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 gap-1.5 px-3 text-sm sm:min-h-10"
            aria-label={selection ? `Your vehicle: ${selection.label}` : 'Select your vehicle'}
          >
            <CarFront className="size-4" aria-hidden />
            <span className="hidden max-w-32 truncate md:inline">
              {hydrated && selection ? selection.label.split('(')[0]?.trim() : 'My vehicle'}
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-80 sm:w-96" align="end">
          <div className="mb-3 grid gap-1">
            <p className="text-sm font-semibold">Your vehicle</p>
            <p className="text-xs text-muted-foreground">
              Fitment declarations show whether sellers confirmed parts for this vehicle. Parts
              without a declaration are never treated as incompatible.
            </p>
          </div>

          <div className="grid gap-3">
            <Field className="grid gap-1.5">
              <FieldLabel className="text-xs font-medium" htmlFor="vehicle-search-input">
                Search make or model
              </FieldLabel>
              <Input
                id="vehicle-search-input"
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPicked(null);
                }}
                placeholder="For example Toyota Corolla"
                value={search}
              />
            </Field>

            {picked ? (
              <p className="flex items-center gap-2 rounded-lg border border-status-success/40 bg-status-success/10 px-3 py-2 text-xs font-medium">
                <Check className="size-3.5 text-status-success" aria-hidden />
                {formatVehicleLabel(picked)}
              </p>
            ) : (
              <ul className="grid max-h-52 gap-1 overflow-y-auto" aria-label="Matching vehicles">
                {results.map((vehicle) => (
                  <li key={vehicle.id}>
                    <button
                      type="button"
                      className="min-h-11 w-full rounded-lg border bg-card px-3 py-2 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring sm:min-h-9"
                      onClick={() => setPicked(vehicle)}
                    >
                      {formatVehicleLabel(vehicle)}
                    </button>
                  </li>
                ))}
                {results.length === 0 && !searchQuery.isPending ? (
                  <li className="px-1 py-2 text-xs text-muted-foreground">
                    No vehicle matches yet. Vehicle definitions are shared platform reference data
                    and grow over time.
                  </li>
                ) : null}
              </ul>
            )}

            <Field className="grid gap-1.5">
              <FieldLabel className="text-xs font-medium" htmlFor="vehicle-year-input">
                Model year (optional)
              </FieldLabel>
              <Input
                id="vehicle-year-input"
                inputMode="numeric"
                onChange={(event) => setYearInput(event.target.value)}
                placeholder="For example 2015"
                value={yearInput}
                aria-invalid={!yearValid}
              />
              {!yearValid ? (
                <p className="text-xs text-destructive">Enter a year between 1900 and 2100.</p>
              ) : null}
            </Field>

            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" disabled={!picked || !yearValid} onClick={confirm}>
                Save vehicle
              </Button>
              {selection ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    clear();
                    close();
                  }}
                >
                  <X className="size-4" aria-hidden /> Clear selection
                </Button>
              ) : null}
            </div>
          </div>
        </PopoverContent>
      </Popover>
    </>
  );
}
