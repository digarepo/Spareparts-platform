import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  SearchSynonymMutationSchema,
  SearchWeightMutationSchema,
  SearchReindexRequestSchema,
  type SearchConfigurationList,
  type SearchIndexStatus,
} from '@spareparts/contracts/search';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import { Textarea } from '@spareparts/ui/components/ui/textarea';
import { GovernanceActionDialog, type GovernanceActionOutcome } from './governance';
import { rebuildSearch, saveSearchConfiguration } from '../lib/search-governance';
import { adminQueryKeys } from '../lib/query/keys';
import { describeAdminError } from '../lib/errors/error-view';

type Configuration = SearchConfigurationList['configurations'][number];
export type SearchAction =
  | {
      kind: 'synonym' | 'weight';
      scope: 'global' | 'tenant';
      tenantId?: string;
      configuration?: Configuration;
    }
  | { kind: 'reindex'; target: SearchIndexStatus['reindexTarget'] };
const fields = ['name', 'description', 'sku', 'category', 'attributes'] as const;
export function SearchGovernanceAction({
  action,
  onClose,
}: {
  action: SearchAction;
  onClose: () => void;
}) {
  const id = useId();
  const client = useQueryClient();
  const existing = action.kind === 'reindex' ? undefined : action.configuration;
  const [key, setKey] = useState(existing?.key ?? '');
  const [terms, setTerms] = useState(
    existing?.configType === 'synonym' ? existing.terms.join('\n') : '',
  );
  const [weights, setWeights] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      fields.map((field) => [
        field,
        existing?.configType === 'weight' && existing.weights[field] !== undefined
          ? String(existing.weights[field])
          : '',
      ]),
    ),
  );
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<GovernanceActionOutcome>();
  const phrase =
    action.kind === 'reindex'
      ? `REINDEX ${action.target.indexName} v${action.target.version}`
      : undefined;
  const mutation = useMutation({
    mutationFn: async (
      input: unknown,
    ): Promise<{ auditReference: string; correlationId: string }> =>
      action.kind === 'reindex'
        ? rebuildSearch(input)
        : saveSearchConfiguration(action.kind, input),
    onSuccess: (result) => {
      setOutcome({
        status: 'success',
        title: action.kind === 'reindex' ? 'Reindex completed' : 'Search configuration saved',
        description:
          action.kind === 'reindex'
            ? 'The verified product index is now active.'
            : 'The new configuration version is active. Other search servers may take up to 30 seconds to refresh.',
        auditReference: result.auditReference,
        correlationId: result.correlationId,
      });
      void client.invalidateQueries({ queryKey: adminQueryKeys.searchGovernance() });
    },
    onError: (error) => {
      const view = describeAdminError(error);
      setOutcome({
        status: 'error',
        title: view.title,
        description: `${view.description} Refresh the page before retrying if the outcome is uncertain.`,
        correlationId: view.correlationId,
      });
      void client.invalidateQueries({ queryKey: adminQueryKeys.searchGovernance() });
    },
  });
  const confirm = () => {
    const input =
      action.kind === 'reindex'
        ? {
            reason,
            entityType: 'product',
            expectedIndexName: action.target.indexName,
            expectedVersion: action.target.version,
            confirmation: phrase,
          }
        : {
            scope: action.scope,
            tenantId: action.tenantId,
            reason,
            ...(action.kind === 'synonym'
              ? {
                  key,
                  terms: terms
                    .split('\n')
                    .map((term) => term.trim())
                    .filter(Boolean),
                }
              : {
                  key: 'product_field_weights',
                  weights: Object.fromEntries(
                    fields
                      .filter((field) => weights[field]?.trim())
                      .map((field) => [field, Number(weights[field])]),
                  ),
                }),
          };
    const schema =
      action.kind === 'reindex'
        ? SearchReindexRequestSchema
        : action.kind === 'synonym'
          ? SearchSynonymMutationSchema
          : SearchWeightMutationSchema;
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const field =
          issue.path[0] === 'weights'
            ? `weights-${String(issue.path[1] ?? 'name')}`
            : String(issue.path[0] ?? 'reason');
        next[field] ??= issue.message;
      }
      setErrors(next);
      document.getElementById(`${id}-${Object.keys(next)[0]}`)?.focus();
      return;
    }
    setErrors({});
    setOutcome(undefined);
    mutation.mutate(parsed.data);
  };
  const field = (
    name: string,
    label: string,
    value: string,
    change: (value: string) => void,
    multiline = false,
  ) => {
    const Control = multiline ? Textarea : Input;
    const helpId = name.startsWith('weights-')
      ? `${id}-weights-help`
      : name === 'key' || name === 'terms'
        ? `${id}-${name}-help`
        : undefined;
    return (
      <Field>
        <FieldLabel htmlFor={`${id}-${name}`}>{label}</FieldLabel>
        <Control
          id={`${id}-${name}`}
          value={value}
          onChange={(event) => change(event.target.value)}
          disabled={
            mutation.isPending ||
            outcome?.status === 'success' ||
            (name === 'key' && Boolean(existing))
          }
          inputMode={name.startsWith('weights-') ? 'decimal' : undefined}
          aria-invalid={Boolean(errors[name])}
          aria-describedby={
            [helpId, errors[name] ? `${id}-${name}-error` : undefined].filter(Boolean).join(' ') ||
            undefined
          }
          autoComplete="off"
        />
        {errors[name] ? (
          <FieldError id={`${id}-${name}-error`} className="text-xs text-destructive">
            {errors[name]}
          </FieldError>
        ) : null}
      </Field>
    );
  };
  return (
    <GovernanceActionDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      layout="columns"
      title={
        action.kind === 'reindex'
          ? 'Reindex product search'
          : action.kind === 'synonym'
            ? 'Save synonym group'
            : 'Save relevance weights'
      }
      description={
        action.kind === 'reindex'
          ? 'Build and verify a new product index, then switch search traffic to it. Product records are unchanged.'
          : 'Save a new version for the selected scope. Existing search configuration history is retained.'
      }
      actionLabel={action.kind === 'reindex' ? 'Reindex search' : 'Save configuration'}
      pendingLabel={action.kind === 'reindex' ? 'Reindexing…' : 'Saving…'}
      requiredPermission="act:search-governance"
      scopeItems={
        action.kind === 'reindex'
          ? [
              { label: 'Search alias', value: action.target.indexName, mono: true },
              { label: 'Target index', value: action.target.physicalIndexName, mono: true },
              { label: 'Version', value: action.target.version },
              { label: 'Affected records', value: 'Product search across all tenants' },
            ]
          : [
              {
                label: 'Scope',
                value:
                  action.scope === 'global' ? 'Global search defaults' : 'Tenant search override',
              },
              ...(action.tenantId
                ? [{ label: 'Tenant ID', value: action.tenantId, mono: true }]
                : []),
              {
                label: 'Configuration',
                value:
                  action.kind === 'weight' ? 'Product field weights' : key || 'New synonym group',
              },
            ]
      }
      typedConfirmation={phrase ? { expectedText: phrase } : undefined}
      isSubmitting={mutation.isPending}
      onConfirm={confirm}
      outcome={outcome}
    >
      <div className="space-y-4">
        {action.kind === 'synonym' ? (
          <>
            {field('key', 'Group key', key, setKey)}
            <FieldDescription id={`${id}-key-help`}>
              Use lowercase letters, numbers, underscores or hyphens.
            </FieldDescription>
            {field('terms', 'Equivalent search terms', terms, setTerms, true)}
            <FieldDescription id={`${id}-terms-help`}>
              Enter 2 to 10 unique terms, one per line.
            </FieldDescription>
          </>
        ) : null}
        {action.kind === 'weight' ? (
          <>
            <FieldDescription id={`${id}-weights-help`}>
              Weights range from 0 to 10. Blank fields use inherited or default weights. Saving
              replaces this scope’s weight override.
            </FieldDescription>
            <div className="grid gap-3 sm:grid-cols-2">
              {fields.map((name) =>
                field(
                  `weights-${name}`,
                  name === 'sku' ? 'SKU' : name[0]!.toUpperCase() + name.slice(1),
                  weights[name] ?? '',
                  (value) => setWeights((prior) => ({ ...prior, [name]: value })),
                ),
              )}
            </div>
            {errors.weights ? (
              <FieldError id={`${id}-weights-error`} className="text-xs text-destructive">
                {errors.weights}
              </FieldError>
            ) : null}
          </>
        ) : null}
        {field('reason', 'Reason for this change', reason, setReason, true)}
      </div>
    </GovernanceActionDialog>
  );
}
