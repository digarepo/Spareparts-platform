/**
 * Product fitment declaration section (Domain AO).
 *
 * @remarks
 * - **Scope:** merchant-dashboard product detail fitment and part-number cards.
 * - **Authority:** validated tenant fitment responses and mutation receipts.
 * - **Invariants:** edges are explicit declarations by the merchant, never
 *   inferred; overlapping fit/exclusion conflicts are surfaced rather than
 *   silently resolved; mutations end in audit receipts and are suppressed in
 *   degraded mode; the neutral buyer state is never presented as incompatibility.
 */

import { useMemo, useState } from 'react';
import { CarFront, CircleAlert, Plus, Trash2, Wrench } from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Input } from '@spareparts/ui/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@spareparts/ui/components/ui/select';
import { Textarea } from '@spareparts/ui/components/ui/textarea';
import { Field, FieldLabel } from '@spareparts/ui/components/ui/field';

import {
  GovernanceActionDialog,
  type GovernanceActionOutcome,
} from '../governance/governance-action-dialog';
import { MerchantButton, MerchantCard } from '../page';
import { ApiError } from '../../lib/api';
import {
  formatVehicleLabel,
  useMerchantFitmentDeclareMutation,
  useMerchantFitmentRetractMutation,
  useMerchantPartNumberDeclareMutation,
  useMerchantPartNumberRemoveMutation,
  useMerchantProductFitmentQuery,
  useMerchantProductPartNumbersQuery,
  useMerchantVehicleSearchQuery,
  type FitmentEdge,
  type Vehicle,
} from '../../lib/fitment';

type FitmentAction =
  | { kind: 'declare-edge' }
  | { kind: 'retract-edge'; edge: FitmentEdge }
  | { kind: 'declare-part-number' }
  | { kind: 'remove-part-number'; partNumberId: string; display: string };

interface ProductFitmentSectionProps {
  productId: string;
  canEdit: boolean;
  mutationsSuppressed: boolean;
}

function failureOutcome(error: unknown, noun: string): GovernanceActionOutcome {
  if (error instanceof ApiError) {
    return {
      status: 'error',
      title: `${noun} failed`,
      description:
        error.status === 403
          ? 'Your account does not have the required catalog action permission.'
          : error.status === 409 || error.status === 422
            ? `${error.message} No change was applied.`
            : `The ${noun.toLowerCase()} could not be completed.`,
      correlationId: error.correlationId,
    };
  }
  return {
    status: 'error',
    title: `${noun} failed`,
    description: 'The request could not be completed.',
  };
}

function edgeYearLabel(edge: FitmentEdge): string {
  if (edge.yearStart === null || edge.yearEnd === null) return 'All years';
  return `${edge.yearStart} to ${edge.yearEnd}`;
}

/**
 * Renders declared fitment edges, conflicts, and part numbers for one product.
 */
export function ProductFitmentSection({
  productId,
  canEdit,
  mutationsSuppressed,
}: ProductFitmentSectionProps) {
  const fitmentQuery = useMerchantProductFitmentQuery(productId);
  const partNumbersQuery = useMerchantProductPartNumbersQuery(productId);
  const declareEdgeMutation = useMerchantFitmentDeclareMutation(productId);
  const retractEdgeMutation = useMerchantFitmentRetractMutation(productId);
  const declarePartMutation = useMerchantPartNumberDeclareMutation(productId);
  const removePartMutation = useMerchantPartNumberRemoveMutation(productId);

  const [action, setAction] = useState<FitmentAction | null>(null);
  const [vehicleQuery, setVehicleQuery] = useState('');
  const [selectedVehicle, setSelectedVehicle] = useState<Vehicle | null>(null);
  const [kindInput, setKindInput] = useState<'fit' | 'exclusion'>('fit');
  const [yearStartInput, setYearStartInput] = useState('');
  const [yearEndInput, setYearEndInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [partNumberInput, setPartNumberInput] = useState('');
  const [partKindInput, setPartKindInput] = useState<'oem' | 'aftermarket' | 'interchange'>('oem');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);

  const editable = canEdit && !mutationsSuppressed;
  const edges = fitmentQuery.data?.edges ?? [];
  const conflicts = fitmentQuery.data?.conflicts ?? [];
  const partNumbers = partNumbersQuery.data?.partNumbers ?? [];

  const conflictedEdgeIds = useMemo(() => {
    const ids = new Set<string>();
    for (const conflict of conflicts) {
      ids.add(conflict.fitEdgeId);
      ids.add(conflict.exclusionEdgeId);
    }
    return ids;
  }, [conflicts]);

  const searchFilters = useMemo(() => {
    const trimmed = vehicleQuery.trim();
    if (!trimmed) return {};
    const [first, ...rest] = trimmed.split(/\s+/);
    return rest.length > 0 ? { make: first, model: rest.join(' ') } : { make: first };
  }, [vehicleQuery]);
  const vehicleSearchQuery = useMerchantVehicleSearchQuery(
    searchFilters,
    action?.kind === 'declare-edge',
  );
  const vehicleResults = vehicleSearchQuery.data ?? [];

  const yearStartValue = yearStartInput.trim()
    ? Number.parseInt(yearStartInput.trim(), 10)
    : undefined;
  const yearEndValue = yearEndInput.trim() ? Number.parseInt(yearEndInput.trim(), 10) : undefined;
  const yearsPaired = (yearStartValue === undefined) === (yearEndValue === undefined);
  const yearsOrdered =
    yearStartValue === undefined || yearEndValue === undefined || yearStartValue <= yearEndValue;
  const yearsValid =
    Number.isInteger(yearStartValue ?? 2000) &&
    Number.isInteger(yearEndValue ?? 2000) &&
    yearsPaired &&
    yearsOrdered;

  const declareReady =
    selectedVehicle !== null &&
    yearsValid &&
    (noteInput.trim() === '' || noteInput.trim().length <= 500);
  const partNumberReady = partNumberInput.trim().length > 0;

  const mutationPending =
    declareEdgeMutation.isPending ||
    retractEdgeMutation.isPending ||
    declarePartMutation.isPending ||
    removePartMutation.isPending;

  function resetDialog() {
    setAction(null);
    setVehicleQuery('');
    setSelectedVehicle(null);
    setKindInput('fit');
    setYearStartInput('');
    setYearEndInput('');
    setNoteInput('');
    setPartNumberInput('');
    setPartKindInput('oem');
    setOutcome(null);
    declareEdgeMutation.reset();
    retractEdgeMutation.reset();
    declarePartMutation.reset();
    removePartMutation.reset();
  }

  function closeDialog(open: boolean) {
    if (!open) resetDialog();
  }

  async function confirmAction() {
    if (!action) return;
    try {
      let auditReference: string;
      let correlationReference: string;
      let successTitle: string;
      let successDescription: string;
      if (action.kind === 'declare-edge') {
        if (!selectedVehicle) return;
        const result = await declareEdgeMutation.mutateAsync({
          vehicleId: selectedVehicle.id,
          kind: kindInput,
          yearStart: yearStartValue,
          yearEnd: yearEndValue,
          note: noteInput.trim() || undefined,
        });
        auditReference = result.auditReference;
        correlationReference = result.correlationReference;
        successTitle = 'Fitment declared';
        successDescription =
          kindInput === 'fit'
            ? 'Buyers with this vehicle now see a declared fit. You remain accountable for this assertion.'
            : 'Buyers with this vehicle now see a declared incompatibility. Exclusions take precedence over any overlapping fit declaration.';
      } else if (action.kind === 'retract-edge') {
        const result = await retractEdgeMutation.mutateAsync(action.edge.id);
        auditReference = result.auditReference;
        correlationReference = result.correlationReference;
        successTitle = 'Fitment declaration retracted';
        successDescription =
          'The declaration no longer affects buyer evaluation. Absence of a declaration is shown as compatibility not confirmed, never as incompatibility.';
      } else if (action.kind === 'declare-part-number') {
        const result = await declarePartMutation.mutateAsync({
          value: partNumberInput.trim(),
          kind: partKindInput,
        });
        auditReference = result.auditReference;
        correlationReference = result.correlationReference;
        successTitle = 'Part number declared';
        successDescription = 'The part number now supports buyer lookup for this product.';
      } else {
        const result = await removePartMutation.mutateAsync(action.partNumberId);
        auditReference = result.auditReference;
        correlationReference = result.correlationReference;
        successTitle = 'Part number removed';
        successDescription = 'The part number no longer resolves to this product.';
      }
      setOutcome({
        status: 'success',
        title: successTitle,
        description: successDescription,
        auditReference,
        correlationId: correlationReference,
      });
    } catch (error) {
      const noun =
        action.kind === 'declare-edge' || action.kind === 'retract-edge'
          ? 'Fitment change'
          : 'Part number change';
      setOutcome(failureOutcome(error, noun));
    }
  }

  const dialogTitle =
    action?.kind === 'declare-edge'
      ? 'Declare vehicle fitment'
      : action?.kind === 'retract-edge'
        ? 'Retract fitment declaration'
        : action?.kind === 'declare-part-number'
          ? 'Declare part number'
          : 'Remove part number';

  return (
    <>
      <MerchantCard icon={<CarFront aria-hidden="true" />} title="Declared vehicle fitment">
        {conflicts.length > 0 ? (
          <div className="mb-3 flex items-start gap-2 rounded-lg border border-warning-border bg-warning text-warning-foreground px-3 py-2 text-xs">
            <CircleAlert
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0 text-warning-foreground"
            />
            <p>
              {conflicts.length === 1
                ? 'One vehicle has overlapping fit and exclusion declarations.'
                : `${conflicts.length} vehicles have overlapping fit and exclusion declarations.`}{' '}
              The exclusion takes precedence for buyers. Retract one declaration to resolve each
              conflict.
            </p>
          </div>
        ) : null}
        <ul className="grid gap-2">
          {edges.map((edge) => (
            <li
              key={edge.id}
              className="flex flex-col gap-3 rounded-lg border bg-card px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="text-xs font-medium">{formatVehicleLabel(edge.vehicle)}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <Badge variant={edge.kind === 'fit' ? 'success' : 'destructive'}>
                    {edge.kind === 'fit' ? 'Fits' : 'Does not fit'}
                  </Badge>
                  <span className="text-xs text-muted-foreground">{edgeYearLabel(edge)}</span>
                  {conflictedEdgeIds.has(edge.id) ? (
                    <Badge variant="warning">Conflict</Badge>
                  ) : null}
                </div>
                {edge.note ? (
                  <p className="mt-1 text-xs text-muted-foreground">{edge.note}</p>
                ) : null}
              </div>
              {editable ? (
                <MerchantButton
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setAction({ kind: 'retract-edge', edge })}
                >
                  <Trash2 aria-hidden="true" /> Retract
                </MerchantButton>
              ) : null}
            </li>
          ))}
          {edges.length === 0 ? (
            <li className="text-xs text-muted-foreground">
              No fitment declared yet. Buyers see compatibility not confirmed for every vehicle,
              which is never presented as incompatibility.
            </li>
          ) : null}
        </ul>
        {editable ? (
          <div className="mt-4 border-t pt-4">
            <MerchantButton
              type="button"
              variant="outline"
              onClick={() => setAction({ kind: 'declare-edge' })}
            >
              <Plus aria-hidden="true" /> Declare fitment
            </MerchantButton>
          </div>
        ) : null}
      </MerchantCard>

      <MerchantCard icon={<Wrench aria-hidden="true" />} title="Part numbers">
        <ul className="grid gap-2">
          {partNumbers.map((partNumber) => (
            <li
              key={partNumber.id}
              className="flex flex-col gap-3 rounded-lg border bg-card px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <code className="font-mono text-xs font-medium">{partNumber.value}</code>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="neutral">
                    {partNumber.kind === 'oem'
                      ? 'OEM'
                      : partNumber.kind === 'aftermarket'
                        ? 'Aftermarket'
                        : 'Interchange'}
                  </Badge>
                </div>
              </div>
              {editable ? (
                <MerchantButton
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setAction({
                      kind: 'remove-part-number',
                      partNumberId: partNumber.id,
                      display: partNumber.value,
                    })
                  }
                >
                  <Trash2 aria-hidden="true" /> Remove
                </MerchantButton>
              ) : null}
            </li>
          ))}
          {partNumbers.length === 0 ? (
            <li className="text-xs text-muted-foreground">
              No part numbers declared. OEM and interchange numbers help buyers find this product by
              the number they already know.
            </li>
          ) : null}
        </ul>
        {editable ? (
          <div className="mt-4 border-t pt-4">
            <MerchantButton
              type="button"
              variant="outline"
              onClick={() => setAction({ kind: 'declare-part-number' })}
            >
              <Plus aria-hidden="true" /> Declare part number
            </MerchantButton>
          </div>
        ) : null}
      </MerchantCard>

      {action ? (
        <GovernanceActionDialog
          actionLabel={
            action.kind === 'retract-edge' || action.kind === 'remove-part-number'
              ? 'Confirm removal'
              : 'Confirm declaration'
          }
          confirmDisabled={
            mutationPending ||
            (action.kind === 'declare-edge' && !declareReady) ||
            (action.kind === 'declare-part-number' && !partNumberReady)
          }
          description="Fitment and part-number declarations are recorded in the catalog audit trail with you as the accountable actor."
          isSubmitting={mutationPending}
          onConfirm={confirmAction}
          onOpenChange={closeDialog}
          open
          outcome={outcome}
          pendingLabel="Saving…"
          layout="columns"
          requiredPermission="act:catalog"
          scopeItems={[
            {
              label: 'Scope',
              value:
                action.kind === 'retract-edge'
                  ? formatVehicleLabel(action.edge.vehicle)
                  : action.kind === 'remove-part-number'
                    ? action.display
                    : 'This product',
            },
            {
              label: 'Result',
              value:
                action.kind === 'declare-edge'
                  ? 'Buyer evaluation updates immediately'
                  : action.kind === 'retract-edge'
                    ? 'Declaration stops affecting buyers'
                    : 'Part-number lookup updates immediately',
            },
          ]}
          title={dialogTitle}
        >
          <div className="space-y-4">
            {action.kind === 'declare-edge' ? (
              <>
                <Field className="grid gap-2">
                  <FieldLabel className="text-xs font-medium" htmlFor="fitment-vehicle-search">
                    Vehicle
                  </FieldLabel>
                  <Input
                    className="min-h-11 sm:min-h-7"
                    disabled={mutationPending}
                    id="fitment-vehicle-search"
                    onChange={(event) => {
                      setVehicleQuery(event.target.value);
                      setSelectedVehicle(null);
                    }}
                    placeholder="Search make or model, for example Toyota Corolla"
                    value={vehicleQuery}
                  />
                  {selectedVehicle ? (
                    <p className="rounded-lg border border-green-600/40 bg-green-600/10 px-3 py-2 text-xs font-medium">
                      {formatVehicleLabel(selectedVehicle)}
                    </p>
                  ) : (
                    <ul className="grid max-h-44 gap-1 overflow-y-auto">
                      {vehicleResults.map((vehicle) => (
                        <li key={vehicle.id}>
                          <button
                            type="button"
                            className="w-full rounded-lg border bg-card px-3 py-2 text-left text-xs hover:bg-accent"
                            onClick={() => setSelectedVehicle(vehicle)}
                          >
                            {formatVehicleLabel(vehicle)}
                          </button>
                        </li>
                      ))}
                      {vehicleQuery.trim() &&
                      vehicleResults.length === 0 &&
                      !vehicleSearchQuery.isPending ? (
                        <li className="text-xs text-muted-foreground">
                          No shared vehicle definition matches. Vehicle definitions are platform
                          reference data; contact support if a common vehicle is missing.
                        </li>
                      ) : null}
                    </ul>
                  )}
                </Field>
                <Field className="grid gap-2">
                  <FieldLabel className="text-xs font-medium" htmlFor="fitment-kind-select">
                    Declaration kind
                  </FieldLabel>
                  <Select
                    value={kindInput}
                    onValueChange={(value) => setKindInput(value as 'fit' | 'exclusion')}
                  >
                    <SelectTrigger className="min-h-11 sm:min-h-7" id="fitment-kind-select">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="fit">Fits this vehicle</SelectItem>
                      <SelectItem value="exclusion">Does not fit this vehicle</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field className="grid gap-2">
                    <FieldLabel className="text-xs font-medium" htmlFor="fitment-year-start">
                      Subrange start year
                    </FieldLabel>
                    <Input
                      className="min-h-11 sm:min-h-7"
                      disabled={mutationPending}
                      id="fitment-year-start"
                      inputMode="numeric"
                      onChange={(event) => setYearStartInput(event.target.value)}
                      placeholder="Optional"
                      value={yearStartInput}
                    />
                  </Field>
                  <Field className="grid gap-2">
                    <FieldLabel className="text-xs font-medium" htmlFor="fitment-year-end">
                      Subrange end year
                    </FieldLabel>
                    <Input
                      className="min-h-11 sm:min-h-7"
                      disabled={mutationPending}
                      id="fitment-year-end"
                      inputMode="numeric"
                      onChange={(event) => setYearEndInput(event.target.value)}
                      placeholder="Optional"
                      value={yearEndInput}
                    />
                  </Field>
                </div>
                {!yearsValid ? (
                  <p className="text-xs text-destructive">
                    Provide both subrange years or neither, with the start year not after the end
                    year. The subrange must stay inside the vehicle definition years.
                  </p>
                ) : null}
                <Field className="grid gap-2">
                  <FieldLabel className="text-xs font-medium" htmlFor="fitment-note-input">
                    Evidence note
                  </FieldLabel>
                  <Textarea
                    className="min-h-16"
                    disabled={mutationPending}
                    id="fitment-note-input"
                    onChange={(event) => setNoteInput(event.target.value)}
                    placeholder="Optional, for example the OEM catalog reference behind this declaration"
                    value={noteInput}
                  />
                </Field>
              </>
            ) : null}
            {action.kind === 'declare-part-number' ? (
              <>
                <Field className="grid gap-2">
                  <FieldLabel className="text-xs font-medium" htmlFor="part-number-input">
                    Part number
                  </FieldLabel>
                  <Input
                    className="min-h-11 sm:min-h-7 font-mono"
                    disabled={mutationPending}
                    id="part-number-input"
                    onChange={(event) => setPartNumberInput(event.target.value)}
                    placeholder="For example 04465-02220"
                    value={partNumberInput}
                  />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field className="grid gap-2">
                    <FieldLabel className="text-xs font-medium" htmlFor="part-kind-select">
                      Number kind
                    </FieldLabel>
                    <Select
                      value={partKindInput}
                      onValueChange={(value) =>
                        setPartKindInput(value as 'oem' | 'aftermarket' | 'interchange')
                      }
                    >
                      <SelectTrigger className="min-h-11 sm:min-h-7" id="part-kind-select">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="oem">OEM</SelectItem>
                        <SelectItem value="aftermarket">Aftermarket</SelectItem>
                        <SelectItem value="interchange">Interchange</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
              </>
            ) : null}
          </div>
        </GovernanceActionDialog>
      ) : null}
    </>
  );
}
