/**
 * Restrictive fitment narrowing control (Domain AO).
 *
 * @remarks The buyer explicitly opts into hiding everything without a
 * declared fit for their vehicle. The copy is deliberately explicit that
 * unconfirmed products are hidden by the filter itself, never because they
 * are incompatible: absence of a declaration is not evidence of
 * incompatibility anywhere in the system.
 */

import { useSearchParams } from 'react-router';
import { CarFront } from 'lucide-react';

import { Checkbox } from '@spareparts/ui/components/ui/checkbox';
import { Field, FieldLabel } from '@spareparts/ui/components/ui/field';

import { useVehicleSelection } from '../../fitment/fitment-api';

/** Renders the restrictive fitment toggle when a vehicle is selected. */
export function FitmentFilter() {
  const { selection, hydrated } = useVehicleSelection();
  const [params, setParams] = useSearchParams();

  if (!hydrated || !selection) return null;

  const active = params.get('fit') === '1';

  function toggle(next: boolean) {
    const updated = new URLSearchParams(params);
    if (next) {
      updated.set('fit', '1');
    } else {
      updated.delete('fit');
    }
    // Narrowing changes the result set, so pagination resets.
    updated.delete('page');
    setParams(updated, { preventScrollReset: true });
  }

  return (
    <div className="flex items-start gap-2.5 rounded-xl border bg-card px-3.5 py-3">
      <Checkbox
        id="fitment-filter-toggle"
        checked={active}
        onCheckedChange={(checked) => toggle(checked === true)}
        aria-describedby="fitment-filter-description"
        className="mt-0.5"
      />
      <Field className="grid gap-0.5">
        <FieldLabel
          htmlFor="fitment-filter-toggle"
          className="flex items-center gap-1.5 text-sm font-medium leading-none"
        >
          <CarFront className="size-4 text-muted-foreground" aria-hidden />
          Only parts declared to fit my vehicle
        </FieldLabel>
        <p id="fitment-filter-description" className="text-xs text-muted-foreground">
          {active ? (
            <>
              Showing only parts sellers declared as fitting your {selection.label}. Parts without a
              declaration are hidden by this filter, not because they are incompatible.
            </>
          ) : (
            <>
              Narrow results to parts with a seller fitment declaration for your {selection.label}.
            </>
          )}
        </p>
      </Field>
    </div>
  );
}

/** Reads whether restrictive fitment narrowing is active in the URL. */
export function readFitmentFilterActive(params: URLSearchParams): boolean {
  return params.get('fit') === '1';
}
