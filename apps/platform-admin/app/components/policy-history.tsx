import { PolicyComparison } from './policy-comparison';
import { Link } from 'react-router';
import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Skeleton } from '@spareparts/ui/components/ui/skeleton';
import { AdminCard } from './page';
import { AdminDataDegradedBanner } from './states/admin-data-degraded-banner';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { describeAdminError } from '../lib/errors/error-view';
import { useAdminPolicyHistoryQuery } from '../lib/policies';
import { AdminButton } from '@/components/page';
import { CopyableId } from './page';

export function PolicyHistory({ policyId }: { policyId: string }) {
  const query = useAdminPolicyHistoryQuery(policyId);
  const degradation = evaluateAdminDataDegradation(
    query.isError ? query.error : undefined,
    Boolean(query.data),
  );
  const data = degradation.mode === 'hidden' ? undefined : query.data;
  const entries = data?.pages.flatMap((page) => page.entries) ?? [];
  const error = query.isError && !data ? describeAdminError(query.error) : undefined;
  const retry = () => void query.refetch();

  return (
    <AdminCard
      title="Deployment history"
      description="Recorded policy snapshots from platform deployments. Recorded times are not exact change times."
    >
      {query.isPending ? (
        <div role="status" aria-label="Loading deployment history">
          <Skeleton className="h-24" />
          <span className="sr-only">Loading deployment history</span>
        </div>
      ) : null}
      {degradation.mode === 'stale' ? (
        <AdminDataDegradedBanner
          degradation={degradation}
          dataUpdatedAt={query.dataUpdatedAt}
          onRetry={retry}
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
            <AdminButton variant="outline" className="mt-3" onClick={retry}>
              Retry history
            </AdminButton>
          ) : null}
        </div>
      ) : null}
      {data && entries.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No deployment snapshots recorded. Earlier policy changes are not available.
        </p>
      ) : null}
      {data ? (
        <>
          {entries.length > 0 ? <PolicyComparison policyId={policyId} entries={entries} /> : null}
          {entries.length > 0 ? (
            <ol className="space-y-5" aria-label="Policy deployment snapshots">
              {entries.map((entry) => (
                <li
                  key={entry.id}
                  className="min-w-0 space-y-2 border-t pt-4 first:border-0 first:pt-0"
                >
                  <p className="break-words text-sm font-medium">{entry.deploymentRef}</p>
                  <p className="break-words text-xs text-muted-foreground">
                    Recorded by {entry.actor} · <ActivityTimestamp value={entry.recordedAt} />
                  </p>
                  <p className="break-words text-xs">{entry.reason}</p>
                  <dl className="grid gap-2 sm:grid-cols-2">
                    {entry.snapshot.settings.map((setting) => (
                      <div key={setting.key}>
                        <dt className="text-xs text-muted-foreground">{setting.label}</dt>
                        <dd className="text-xs font-medium tabular-nums">
                          {setting.value.toLocaleString('en-GB', { maximumFractionDigits: 20 })}{' '}
                          {setting.value === 1 ? setting.unit.replace(/s$/, '') : setting.unit}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <p className="text-xs text-muted-foreground">
                    Reference: <CopyableId value={entry.correlationId} label="correlation ID" />
                  </p>
                  <AdminButton
                    asChild
                    variant="link"
                    className="h-auto max-w-full justify-start whitespace-normal px-0"
                  >
                    <Link
                      to={`/audit/${entry.id}`}
                      aria-label={`View audit record for ${entry.deploymentRef}`}
                    >
                      View audit record
                    </Link>
                  </AdminButton>
                </li>
              ))}
            </ol>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-2">
            <AdminButton variant="outline" disabled={query.isFetching} onClick={retry}>
              {query.isFetching && !query.isFetchingNextPage ? 'Refreshing…' : 'Refresh history'}
            </AdminButton>
            {query.hasNextPage ? (
              <AdminButton
                variant="outline"
                disabled={query.isFetching}
                onClick={() => void query.fetchNextPage()}
              >
                {query.isFetchingNextPage ? 'Loading…' : 'Load older snapshots'}
              </AdminButton>
            ) : null}
          </div>
        </>
      ) : null}
    </AdminCard>
  );
}
