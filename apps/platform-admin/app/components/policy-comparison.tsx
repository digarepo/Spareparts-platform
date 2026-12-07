import { useId } from 'react';
import { useSearchParams } from 'react-router';
import {
  AdminPolicyDiffQuerySchema,
  type AdminPolicyHistoryEntry,
} from '@spareparts/contracts/admin';
import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';
import { Field, FieldError, FieldLabel } from '@spareparts/ui/components/ui/field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@spareparts/ui/components/ui/select';
import { Skeleton } from '@spareparts/ui/components/ui/skeleton';
import { AdminDataDegradedBanner } from './states/admin-data-degraded-banner';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { describeAdminError } from '../lib/errors/error-view';
import { useAdminPolicyDiffQuery } from '../lib/policies';
import { AdminButton } from '@/components/page';
import { CopyableId } from './page';

export function PolicyComparison({
  policyId,
  entries,
}: {
  policyId: string;
  entries: AdminPolicyHistoryEntry[];
}) {
  const [params, setParams] = useSearchParams();
  const id = useId();
  const from = params.get('from') ?? entries[0]!.id;
  const to = params.get('to') ?? 'current';
  const valid = AdminPolicyDiffQuerySchema.safeParse({ from, to }).success;
  const query = useAdminPolicyDiffQuery(policyId, from, to, valid);
  const degradation = evaluateAdminDataDegradation(
    query.isError ? query.error : undefined,
    Boolean(query.data),
  );
  const data = valid && degradation.mode !== 'hidden' ? query.data : undefined;
  const error = valid && query.isError && !data ? describeAdminError(query.error) : undefined;
  const options = [
    { id: 'current', label: 'Current effective values' },
    ...entries.map((entry) => ({ id: entry.id, label: entry.deploymentRef })),
  ];
  for (const selected of [from, to]) {
    if (selected && !options.some((option) => option.id === selected))
      options.push({ id: selected, label: `Snapshot ${selected}` });
  }
  const select = (side: 'from' | 'to', value: string) => {
    const next = new URLSearchParams(params);
    next.set('policy', policyId);
    next.set('from', side === 'from' ? value : from);
    next.set('to', side === 'to' ? value : to);
    setParams(next);
  };
  const display = (value: string | number | boolean | null) =>
    value === null
      ? 'Not present'
      : typeof value === 'boolean'
        ? value
          ? 'Yes'
          : 'No'
        : typeof value === 'number'
          ? value.toLocaleString('en-GB', { maximumFractionDigits: 20 })
          : value;

  return (
    <section className="mt-5 min-w-0 space-y-4 border-t pt-4" aria-labelledby={`${id}-heading`}>
      <h4 id={`${id}-heading`} className="text-sm font-semibold">
        Compare snapshots
      </h4>
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        Compare recorded values with another deployment or the current rules. Load older snapshots
        below for more choices.
      </p>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {(['from', 'to'] as const).map((side) => (
          <Field key={side} className="min-w-0" data-invalid={!valid || undefined}>
            <FieldLabel htmlFor={`${id}-${side}`}>
              {side === 'from' ? 'Before' : 'After'}
            </FieldLabel>
            <Select
              value={side === 'from' ? from : to}
              onValueChange={(value) => select(side, value)}
            >
              <SelectTrigger
                id={`${id}-${side}`}
                className="w-full min-w-0"
                aria-invalid={!valid}
                aria-describedby={`${id}-help${valid ? '' : ` ${id}-error`}`}
              >
                <SelectValue placeholder="Select a version" />
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        ))}
      </div>
      {!valid ? (
        <FieldError id={`${id}-error`} className="text-xs text-destructive">
          Select two different valid versions.
        </FieldError>
      ) : null}
      {valid && query.isPending ? (
        <div role="status" aria-label="Comparing snapshots">
          <Skeleton className="h-24" />
          <span className="sr-only">Comparing snapshots</span>
        </div>
      ) : null}
      {valid && degradation.mode === 'stale' ? (
        <AdminDataDegradedBanner
          degradation={degradation}
          dataUpdatedAt={query.dataUpdatedAt}
          onRetry={() => void query.refetch()}
        />
      ) : null}
      {error ? (
        <div role="alert">
          <p className="text-sm font-medium">{error.title}</p>
          <p className="text-xs text-muted-foreground">{error.description}</p>
          {error.correlationId ? (
            <p className="text-xs">
              Reference: <CopyableId value={error.correlationId} label="correlation ID" />
            </p>
          ) : null}
          {error.retryable ? (
            <AdminButton className="mt-3" variant="outline" onClick={() => void query.refetch()}>
              Retry comparison
            </AdminButton>
          ) : null}
        </div>
      ) : null}
      {data ? (
        <>
          <dl className="grid gap-4 sm:grid-cols-2">
            {[data.from, data.to].map((version, index) => (
              <div key={index} className="min-w-0 space-y-1">
                <dt className="text-xs text-muted-foreground">
                  {index === 0 ? 'Before' : 'After'}
                </dt>
                <dd className="break-words text-sm font-medium">{version.label}</dd>
                <dd className="break-all text-xs text-muted-foreground">
                  {version.id === 'current'
                    ? 'Live values, not a recorded deployment'
                    : `Snapshot: ${version.id}`}
                </dd>
                {version.recordedAt ? (
                  <dd className="text-xs text-muted-foreground">
                    Recorded <ActivityTimestamp value={version.recordedAt} />
                  </dd>
                ) : null}
              </div>
            ))}
          </dl>
          {data.changes.length === 0 ? (
            <p role="status" className="text-xs">
              No policy differences between these selections.
            </p>
          ) : (
            <ul aria-label="Policy differences" className="space-y-4">
              {data.changes.map((change) => (
                <li key={change.path} className="min-w-0 space-y-3 rounded-lg border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="break-words text-sm font-medium">{change.label}</p>
                    <Badge
                      variant={
                        change.change === 'added'
                          ? 'success'
                          : change.change === 'removed'
                            ? 'destructive'
                            : 'warning'
                      }
                    >
                      {change.change === 'added'
                        ? 'Added'
                        : change.change === 'removed'
                          ? 'Removed'
                          : 'Changed'}
                    </Badge>
                  </div>
                  <p className="break-all font-mono text-xs text-muted-foreground">{change.path}</p>
                  <dl className="grid gap-3 sm:grid-cols-2">
                    {[change.before, change.after].map((value, index) => (
                      <div key={index} className="min-w-0">
                        <dt className="text-xs text-muted-foreground">
                          {index === 0 ? 'Before' : 'After'}
                        </dt>
                        <dd className="mt-1 break-words text-xs">{display(value)}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          )}
          <AdminButton
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {query.isFetching ? 'Refreshing…' : 'Refresh comparison'}
          </AdminButton>
        </>
      ) : null}
    </section>
  );
}
