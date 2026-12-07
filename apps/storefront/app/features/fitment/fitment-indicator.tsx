/**
 * Buyer-facing fitment evaluation display (Domain AO).
 *
 * @remarks The three states are visually and semantically separate by
 * contract: declared fit, declared exclusion, and the neutral unconfirmed
 * state, which is never presented as incompatibility. Without a vehicle
 * selection the control invites selection instead of evaluating.
 */

import { useQuery } from '@tanstack/react-query';
import { CarFront, CircleCheck, CircleX, HelpCircle } from 'lucide-react';

import { productFitmentQueryOptions, useVehicleSelection } from './fitment-api';

interface FitmentIndicatorProps {
  productId: string;
}

/** Renders the three-state fitment evaluation for one product. */
export function FitmentIndicator({ productId }: FitmentIndicatorProps) {
  const { selection, hydrated } = useVehicleSelection();
  const evaluationQuery = useQuery(productFitmentQueryOptions(productId, selection));

  if (!hydrated) return null;

  if (!selection) {
    return (
      <div className="flex items-start gap-2.5 rounded-xl border bg-card px-3.5 py-3 text-sm">
        <CarFront className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <p className="text-muted-foreground">
          <span className="font-medium text-foreground">Compatibility not checked.</span> Select
          your vehicle above to see whether sellers declared this part as fitting it.
        </p>
      </div>
    );
  }

  if (evaluationQuery.isPending) {
    return (
      <div className="flex items-start gap-2.5 rounded-xl border bg-card px-3.5 py-3 text-sm">
        <CarFront className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <p className="text-muted-foreground">Checking declared compatibility for your vehicle...</p>
      </div>
    );
  }

  const evaluation = evaluationQuery.data?.evaluation ?? 'unconfirmed';

  if (evaluation === 'fit') {
    return (
      <div className="flex items-start gap-2.5 rounded-xl border border-emerald-600/40 bg-emerald-600/10 px-3.5 py-3 text-sm">
        <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden />
        <p>
          <span className="font-medium">Declared fit for your vehicle.</span>{' '}
          <span className="text-muted-foreground">
            The seller declared compatibility with your {selection.label}. Declarations are
            seller-accountable statements, not a marketplace guarantee.
          </span>
        </p>
      </div>
    );
  }

  if (evaluation === 'excluded') {
    return (
      <div className="flex items-start gap-2.5 rounded-xl border border-red-600/40 bg-red-600/10 px-3.5 py-3 text-sm">
        <CircleX className="mt-0.5 size-4 shrink-0 text-red-700 dark:text-red-300" aria-hidden />
        <p>
          <span className="font-medium">Declared incompatible with your vehicle.</span>{' '}
          <span className="text-muted-foreground">
            The seller declared that this part does not fit your {selection.label}.
          </span>
        </p>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-2.5 rounded-xl border bg-card px-3.5 py-3 text-sm">
      <HelpCircle className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <p className="text-muted-foreground">
        <span className="font-medium text-foreground">Compatibility not confirmed.</span> No seller
        declaration covers your {selection.label}. This is not evidence of incompatibility: the
        part may still fit. Verify the part number with your vehicle documentation before ordering.
      </p>
    </div>
  );
}
