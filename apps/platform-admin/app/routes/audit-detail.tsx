/**
 * Defines the guarded `audit-detail` admin route module.
 *
 * @remarks
 * The leaf feature is intentionally a placeholder until its dedicated implementation task.
 * Access is enforced by the parent guarded layout before this module renders.
 */

import type { Route } from './+types/audit-detail';

import { Link, useParams } from 'react-router';
import { Button, Skeleton } from '@spareparts/ui';
import { AdminCard, AdminPage, AdminPageHeader, AdminLastRefreshed } from '../components/page';
import { AdminDataDegradedBanner } from '../components/states/admin-data-degraded-banner';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { describeAdminError } from '../lib/errors/error-view';
import { formatDateTime } from '../lib/format';
import { useAdminPolicyAuditQuery } from '../lib/policies';
import { getAdminRouteMeta } from '../lib/navigation';

/**
 * Provides conservative document metadata for the `audit-detail` route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('audit-detail');
}

/**
 * Renders the guarded placeholder for the `audit-detail` administrative area.
 *
 * @returns The route placeholder composed from the authoritative inventory.
 */
export default function AuditDetailRoute() {
  const { eventId = '' } = useParams();
  const query = useAdminPolicyAuditQuery(eventId);
  const degradation = evaluateAdminDataDegradation(
    query.isError ? query.error : undefined,
    Boolean(query.data),
  );
  const data = degradation.mode === 'hidden' ? undefined : query.data;
  const event = data?.event;
  const error = query.isError && !data ? describeAdminError(query.error) : undefined;
  const refresh = () => void query.refetch();
  return (
    <AdminPage>
      <AdminPageHeader
        title="Audit record"
        eyebrow="Platform administration"
        description={
          event
            ? `Deployment snapshot for ${event.snapshot.name}.`
            : 'Review recorded deployment evidence.'
        }
        metadata={data ? <AdminLastRefreshed refreshedAt={query.dataUpdatedAt} /> : undefined}
        actions={
          <Button asChild variant="outline">
            <Link
              to={event ? `/policies?policy=${encodeURIComponent(event.snapshot.id)}` : '/policies'}
            >
              Back to policies
            </Link>
          </Button>
        }
      />
      {query.isPending && !data ? (
        <div role="status" aria-label="Loading audit record">
          <Skeleton className="h-64" />
          <span className="sr-only">Loading audit record</span>
        </div>
      ) : null}
      {degradation.mode === 'stale' ? (
        <AdminDataDegradedBanner
          degradation={degradation}
          dataUpdatedAt={query.dataUpdatedAt}
          onRetry={refresh}
        />
      ) : null}
      {error ? (
        <AdminCard title={error.title} description={error.description}>
          {error.correlationId ? (
            <p className="break-all text-xs">Reference: {error.correlationId}</p>
          ) : null}
          {error.retryable ? (
            <Button className="mt-4" variant="outline" onClick={refresh}>
              Retry
            </Button>
          ) : null}
        </AdminCard>
      ) : null}
      {event ? (
        <>
          <AdminCard
            title="Deployment recorded"
            description="This record confirms the captured values, not the exact time they took effect."
          >
            <dl className="grid gap-4 sm:grid-cols-2">
              {[
                ['Deployment', event.deploymentRef],
                ['Recorded by', event.actor],
                ['Reason', event.reason],
                ['Record ID', event.id],
                ['Correlation reference', event.correlationId],
              ].map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="mt-1 break-words text-sm">{value}</dd>
                </div>
              ))}
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Recorded at</dt>
                <dd className="mt-1 text-sm">
                  <time dateTime={event.recordedAt}>{formatDateTime(event.recordedAt)}</time>
                </dd>
              </div>
            </dl>
          </AdminCard>
          <AdminCard title={event.snapshot.name} description={event.snapshot.description}>
            <p className="mb-4 text-sm text-muted-foreground">{event.snapshot.scope}</p>
            <dl className="grid gap-4 sm:grid-cols-2">
              {event.snapshot.settings.map((setting) => (
                <div key={setting.key} className="min-w-0">
                  <dt className="text-xs text-muted-foreground">{setting.label}</dt>
                  <dd className="mt-1 break-words text-sm font-medium tabular-nums">
                    {setting.value.toLocaleString('en-GB', { maximumFractionDigits: 20 })}{' '}
                    {setting.value === 1 ? setting.unit.replace(/s$/, '') : setting.unit}
                  </dd>
                </div>
              ))}
            </dl>
            <Button
              className="mt-4"
              disabled={query.isFetching}
              variant="outline"
              onClick={refresh}
            >
              {query.isFetching ? 'Refreshing…' : 'Refresh record'}
            </Button>
          </AdminCard>
        </>
      ) : null}
    </AdminPage>
  );
}
