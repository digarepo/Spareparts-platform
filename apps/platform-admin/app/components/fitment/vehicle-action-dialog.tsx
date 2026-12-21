/**
 * Governed vehicle definition creation and refinement dialog.
 *
 * @remarks
 * - **Scope:** platform-admin fitment reference mutations.
 * - **Authority:** Domain AO vehicle contracts and the admin fitment API.
 * - **Invariants:** a governance reason is mandatory, validation runs against
 *   the shared zod contracts before submission, year ranges stay ordered, and
 *   outcomes surface audit and correlation references.
 */

import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { VehicleCreateRequestSchema, type Vehicle } from '@spareparts/contracts/fitment';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';

import { GovernanceActionDialog, type GovernanceActionOutcome } from '../governance';
import { createVehicle, refineVehicle } from '../../lib/fitment';
import { adminQueryKeys } from '../../lib/query/keys';
import { describeAdminError } from '../../lib/errors/error-view';

export type VehicleAction = { kind: 'create' } | { kind: 'refine'; vehicle: Vehicle };

export function VehicleActionDialog({
  action,
  onClose,
}: {
  action: VehicleAction;
  onClose: () => void;
}) {
  const id = useId();
  const client = useQueryClient();
  const existing = action.kind === 'refine' ? action.vehicle : undefined;

  const [make, setMake] = useState(existing?.make ?? '');
  const [model, setModel] = useState(existing?.model ?? '');
  const [generation, setGeneration] = useState(existing?.generation ?? '');
  const [marketVariant, setMarketVariant] = useState(existing?.marketVariant ?? '');
  const [yearStart, setYearStart] = useState(existing ? String(existing.yearStart) : '');
  const [yearEnd, setYearEnd] = useState(existing ? String(existing.yearEnd) : '');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<GovernanceActionOutcome>();

  const mutation = useMutation({
    mutationFn: async (input: unknown) =>
      action.kind === 'create' ? createVehicle(input) : refineVehicle(action.vehicle.id, input),
    onSuccess: (result) => {
      setOutcome({
        status: 'success',
        title:
          action.kind === 'create' ? 'Vehicle definition created' : 'Vehicle definition refined',
        description:
          'The shared reference is updated. Merchants declaring fitment see the refined definition immediately.',
        auditReference: result.auditReference,
        correlationId: result.correlationReference,
      });
      void client.invalidateQueries({ queryKey: adminQueryKeys.fitmentVehicles({}) });
    },
    onError: (error) => {
      const view = describeAdminError(error);
      setOutcome({
        status: 'error',
        title: view.title,
        description: `${view.description} Refresh the list before retrying if the outcome is uncertain.`,
        correlationId: view.correlationId,
      });
      void client.invalidateQueries({ queryKey: adminQueryKeys.fitmentVehicles({}) });
    },
  });

  const confirm = () => {
    const base = {
      make,
      model,
      generation: generation.trim(),
      marketVariant: marketVariant.trim(),
      yearStart: Number(yearStart),
      yearEnd: Number(yearEnd),
    };
    const input =
      action.kind === 'create'
        ? { ...base, reason }
        : {
            reason,
            ...(make !== existing?.make ? { make } : {}),
            ...(model !== existing?.model ? { model } : {}),
            ...(generation.trim() !== existing?.generation
              ? { generation: generation.trim() }
              : {}),
            ...(marketVariant.trim() !== existing?.marketVariant
              ? { marketVariant: marketVariant.trim() }
              : {}),
            ...(Number(yearStart) !== existing?.yearStart ? { yearStart: Number(yearStart) } : {}),
            ...(Number(yearEnd) !== existing?.yearEnd ? { yearEnd: Number(yearEnd) } : {}),
          };

    if (action.kind === 'create') {
      const parsed = VehicleCreateRequestSchema.safeParse(base);
      if (!parsed.success) {
        const next: Record<string, string> = {};
        for (const issue of parsed.error.issues) {
          next[String(issue.path[0] ?? 'make')] ??= issue.message;
        }
        if (!reason.trim()) next.reason = 'A governance reason is required';
        setErrors(next);
        document.getElementById(`${id}-${Object.keys(next)[0]}`)?.focus();
        return;
      }
    } else {
      const next: Record<string, string> = {};
      if (!reason.trim()) next.reason = 'A governance reason is required';
      if (make.trim().length === 0) next.make = 'Make is required';
      if (model.trim().length === 0) next.model = 'Model is required';
      if (
        !Number.isInteger(Number(yearStart)) ||
        Number(yearStart) < 1900 ||
        Number(yearStart) > 2100
      ) {
        next.yearStart = 'Enter a year between 1900 and 2100';
      }
      if (!Number.isInteger(Number(yearEnd)) || Number(yearEnd) < 1900 || Number(yearEnd) > 2100) {
        next.yearEnd = 'Enter a year between 1900 and 2100';
      }
      if (!next.yearStart && !next.yearEnd && Number(yearStart) > Number(yearEnd)) {
        next.yearEnd = 'yearStart must not exceed yearEnd';
      }
      if (Object.keys(input).length === 1) {
        next.reason = 'Change at least one field before refining';
      }
      if (Object.keys(next).length > 0) {
        setErrors(next);
        document.getElementById(`${id}-${Object.keys(next)[0]}`)?.focus();
        return;
      }
    }
    if (action.kind === 'create' && !reason.trim()) {
      setErrors({ reason: 'A governance reason is required' });
      document.getElementById(`${id}-reason`)?.focus();
      return;
    }

    setErrors({});
    setOutcome(undefined);
    mutation.mutate(input);
  };

  const field = (
    name: string,
    label: string,
    value: string,
    change: (value: string) => void,
    options: { placeholder?: string; inputMode?: 'decimal' | 'numeric'; help?: string } = {},
  ) => (
    <Field>
      <FieldLabel htmlFor={`${id}-${name}`}>{label}</FieldLabel>
      <Input
        id={`${id}-${name}`}
        value={value}
        onChange={(event) => change(event.target.value)}
        disabled={mutation.isPending || outcome?.status === 'success'}
        placeholder={options.placeholder}
        inputMode={options.inputMode}
        aria-invalid={Boolean(errors[name])}
        aria-describedby={
          [
            options.help ? `${id}-${name}-help` : undefined,
            errors[name] ? `${id}-${name}-error` : undefined,
          ]
            .filter(Boolean)
            .join(' ') || undefined
        }
        autoComplete="off"
      />
      {options.help ? (
        <FieldDescription id={`${id}-${name}-help`}>{options.help}</FieldDescription>
      ) : null}
      {errors[name] ? (
        <FieldError id={`${id}-${name}-error`} className="text-xs text-destructive">
          {errors[name]}
        </FieldError>
      ) : null}
    </Field>
  );

  return (
    <GovernanceActionDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      layout="columns"
      title={action.kind === 'create' ? 'New vehicle definition' : 'Refine vehicle definition'}
      description={
        action.kind === 'create'
          ? 'Create a shared vehicle definition merchants can declare fitment against. Use only verified make, model and year information.'
          : 'Refine descriptive detail without invalidating existing fitment declarations. Year ranges cannot narrow while declarations reference this definition.'
      }
      actionLabel={action.kind === 'create' ? 'Create definition' : 'Save refinement'}
      pendingLabel={action.kind === 'create' ? 'Creating…' : 'Saving…'}
      requiredPermission="act:fitment-reference"
      scopeItems={
        action.kind === 'refine'
          ? [
              { label: 'Vehicle', value: `${existing?.make} ${existing?.model}` },
              { label: 'Definition ID', value: existing?.id ?? '', mono: true },
              { label: 'Affected records', value: 'Shared fitment reference across all tenants' },
            ]
          : [
              { label: 'Vehicle', value: `${make || 'New make'} ${model || ''}`.trim() },
              { label: 'Affected records', value: 'Shared fitment reference across all tenants' },
            ]
      }
      isSubmitting={mutation.isPending}
      onConfirm={confirm}
      outcome={outcome}
    >
      <div className="space-y-4">
        {field('make', 'Make', make, setMake, { placeholder: 'Toyota' })}
        {field('model', 'Model', model, setModel, { placeholder: 'Corolla' })}
        {field('generation', 'Generation', generation, setGeneration, {
          placeholder: 'E140',
          help: 'Optional. Use the manufacturer generation or chassis code when known.',
        })}
        <div className="grid grid-cols-2 gap-3">
          {field('yearStart', 'First year', yearStart, setYearStart, {
            placeholder: '2000',
            inputMode: 'numeric',
          })}
          {field('yearEnd', 'Last year', yearEnd, setYearEnd, {
            placeholder: '2007',
            inputMode: 'numeric',
          })}
        </div>
        {field('marketVariant', 'Market variant', marketVariant, setMarketVariant, {
          placeholder: 'Optional',
          help: 'Optional market or regional variant descriptor.',
        })}
        <Field>
          <FieldLabel htmlFor={`${id}-reason`}>Governance reason</FieldLabel>
          <Input
            id={`${id}-reason`}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            disabled={mutation.isPending || outcome?.status === 'success'}
            placeholder="Why is this change being made"
            aria-invalid={Boolean(errors.reason)}
            aria-describedby={errors.reason ? `${id}-reason-error` : undefined}
            autoComplete="off"
          />
          {errors.reason ? (
            <FieldError id={`${id}-reason-error`} className="text-xs text-destructive">
              {errors.reason}
            </FieldError>
          ) : null}
        </Field>
      </div>
    </GovernanceActionDialog>
  );
}
