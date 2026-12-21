/**
 * Governed shared category creation, edit, and deactivation dialog.
 *
 * @remarks
 * - **Scope:** platform-admin catalog reference mutations.
 * - **Authority:** Domain I admin taxonomy contracts and the admin catalog API.
 * - **Invariants:** a governance reason is mandatory, labels stay unique among
 *   live siblings (server-enforced), deactivation requires exact typed label
 *   confirmation because it affects every merchant, and outcomes surface
 *   audit and correlation references.
 */

import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AdminTaxonomyCreateRequestSchema,
  type AdminTaxonomyNode,
} from '@spareparts/contracts/catalog';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';

import { GovernanceActionDialog, type GovernanceActionOutcome } from '../governance';
import {
  createSharedTaxonomy,
  deactivateSharedTaxonomy,
  updateSharedTaxonomy,
} from '../../lib/catalog-reference';
import { adminQueryKeys } from '../../lib/query/keys';
import { describeAdminError } from '../../lib/errors/error-view';

export type TaxonomyAction =
  | { kind: 'create'; parent: AdminTaxonomyNode | null }
  | { kind: 'edit'; node: AdminTaxonomyNode }
  | { kind: 'deactivate'; node: AdminTaxonomyNode };

export function TaxonomyActionDialog({
  action,
  onClose,
}: {
  action: TaxonomyAction;
  onClose: () => void;
}) {
  const id = useId();
  const client = useQueryClient();

  const editing = action.kind === 'edit' ? action.node : undefined;
  const [label, setLabel] = useState(editing?.label ?? '');
  const [sortOrder, setSortOrder] = useState(
    editing?.sortOrder !== null && editing?.sortOrder !== undefined
      ? String(editing.sortOrder)
      : '',
  );
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<GovernanceActionOutcome>();

  const mutation = useMutation({
    mutationFn: async (input: { payload: unknown }) => {
      if (action.kind === 'create') return createSharedTaxonomy(input.payload);
      if (action.kind === 'edit') return updateSharedTaxonomy(action.node.id, input.payload);
      return deactivateSharedTaxonomy(action.node.id, input.payload);
    },
    onSuccess: (result) => {
      setOutcome({
        status: 'success',
        title:
          action.kind === 'create'
            ? 'Category created'
            : action.kind === 'edit'
              ? 'Category updated'
              : 'Category deactivated',
        description:
          action.kind === 'deactivate'
            ? 'The category no longer accepts new classifications. Historical classifications retain their meaning.'
            : 'The shared category tree is updated. Merchants see the change when they classify products.',
        auditReference: result.auditReference,
        correlationId: result.correlationReference,
      });
      void client.invalidateQueries({ queryKey: adminQueryKeys.catalogReference() });
    },
    onError: (error) => {
      const view = describeAdminError(error);
      setOutcome({
        status: 'error',
        title: view.title,
        description: `${view.description} Refresh the tree before retrying if the outcome is uncertain.`,
        correlationId: view.correlationId,
      });
      void client.invalidateQueries({ queryKey: adminQueryKeys.catalogReference() });
    },
  });

  const confirm = () => {
    const next: Record<string, string> = {};
    if (!reason.trim()) next.reason = 'A governance reason is required';

    let payload: unknown;
    if (action.kind === 'create') {
      const sortOrderValue = sortOrder.trim() === '' ? undefined : Number(sortOrder);
      const candidate = {
        parentId: action.parent?.id ?? null,
        label: label.trim(),
        ...(sortOrderValue !== undefined ? { sortOrder: sortOrderValue } : {}),
      };
      const parsed = AdminTaxonomyCreateRequestSchema.safeParse(candidate);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          next[String(issue.path[0] ?? 'label')] ??= issue.message;
        }
      } else {
        payload = { ...parsed.data, reason: reason.trim() };
      }
    } else if (action.kind === 'edit') {
      const changes: Record<string, unknown> = {};
      if (label.trim() !== action.node.label) changes.label = label.trim();
      const sortOrderValue = sortOrder.trim() === '' ? null : Number(sortOrder);
      if (sortOrderValue !== action.node.sortOrder) {
        if (sortOrderValue !== null) changes.sortOrder = sortOrderValue;
      }
      if (label.trim().length === 0) next.label = 'Label is required';
      if (
        sortOrderValue !== null &&
        (!Number.isInteger(sortOrderValue) || sortOrderValue < 0 || sortOrderValue > 100000)
      ) {
        next.sortOrder = 'Enter a whole number from 0 to 100000, or leave blank';
      }
      if (Object.keys(changes).length === 0 && !next.label && !next.sortOrder) {
        next.reason = 'Change at least one field before saving';
      }
      payload = { ...changes, reason: reason.trim() };
    } else {
      payload = { reason: reason.trim() };
    }

    if (Object.keys(next).length > 0) {
      setErrors(next);
      document.getElementById(`${id}-${Object.keys(next)[0]}`)?.focus();
      return;
    }
    setErrors({});
    setOutcome(undefined);
    mutation.mutate({ payload });
  };

  const isDeactivating = action.kind === 'deactivate';
  const targetNode = action.kind === 'create' ? action.parent : action.node;
  const title =
    action.kind === 'create'
      ? action.parent
        ? `New child category under ${action.parent.label}`
        : 'New root category'
      : action.kind === 'edit'
        ? 'Edit category'
        : 'Deactivate category';

  return (
    <GovernanceActionDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      layout="columns"
      title={title}
      description={
        action.kind === 'create'
          ? 'Create a shared category merchants can classify products against. Use accurate automotive part terminology.'
          : action.kind === 'edit'
            ? 'Rename or reorder this shared category. The change applies everywhere the category appears.'
            : 'Deactivation is soft: the category stops accepting new classifications but historical meaning is preserved. Categories with active children cannot be deactivated.'
      }
      actionLabel={
        action.kind === 'create'
          ? 'Create category'
          : action.kind === 'edit'
            ? 'Save changes'
            : 'Deactivate'
      }
      pendingLabel={
        action.kind === 'create'
          ? 'Creating…'
          : action.kind === 'edit'
            ? 'Saving…'
            : 'Deactivating…'
      }
      destructive={isDeactivating}
      requiredPermission="act:catalog-reference"
      scopeItems={[
        ...(targetNode
          ? [
              { label: 'Category', value: targetNode.label },
              { label: 'Category ID', value: targetNode.id, mono: true },
            ]
          : [{ label: 'Position', value: 'Root of the shared tree' }]),
        { label: 'Affected records', value: 'Shared product classification across all tenants' },
      ]}
      typedConfirmation={
        isDeactivating && action.kind === 'deactivate'
          ? {
              expectedText: action.node.label,
              label: 'Type the category label to confirm',
              description: 'Deactivation affects every merchant classifying against this category.',
            }
          : undefined
      }
      isSubmitting={mutation.isPending}
      onConfirm={confirm}
      outcome={outcome}
    >
      <div className="space-y-4">
        {!isDeactivating ? (
          <>
            <Field>
              <FieldLabel htmlFor={`${id}-label`}>Label</FieldLabel>
              <Input
                id={`${id}-label`}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                disabled={mutation.isPending || outcome?.status === 'success'}
                placeholder="Brake pads"
                aria-invalid={Boolean(errors.label)}
                aria-describedby={errors.label ? `${id}-label-error` : undefined}
                autoComplete="off"
              />
              {errors.label ? (
                <FieldError id={`${id}-label-error`} className="text-xs text-destructive">
                  {errors.label}
                </FieldError>
              ) : null}
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-sortOrder`}>Sort order</FieldLabel>
              <Input
                id={`${id}-sortOrder`}
                value={sortOrder}
                onChange={(event) => setSortOrder(event.target.value)}
                disabled={mutation.isPending || outcome?.status === 'success'}
                placeholder="Optional"
                inputMode="numeric"
                aria-invalid={Boolean(errors.sortOrder)}
                aria-describedby={`${id}-sortOrder-help${errors.sortOrder ? ` ${id}-sortOrder-error` : ''}`}
                autoComplete="off"
              />
              <FieldDescription id={`${id}-sortOrder-help`}>
                Optional sibling ordering. Lower values appear first.
              </FieldDescription>
              {errors.sortOrder ? (
                <FieldError id={`${id}-sortOrder-error`} className="text-xs text-destructive">
                  {errors.sortOrder}
                </FieldError>
              ) : null}
            </Field>
          </>
        ) : null}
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
