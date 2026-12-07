/**
 * Defines the guarded `audit-detail` admin route module.
 *
 * @remarks
 * Read-only drilldown for a single audit event from the normalized feed.
 * The event reference carries its source (`<source>:<id>`); bare ids resolve
 * to policy deployment records for backward compatibility.
 */

import type { Route } from './+types/audit-detail';

import { Link, useParams } from 'react-router';
import { Badge } from '@spareparts/ui/components/ui/badge';
import { Skeleton } from '@spareparts/ui/components/ui/skeleton';
import {
  AdminCard,
  AdminLastRefreshed,
  AdminPage,
  AdminPageHeader,
  AdminSection,
  AdminButton,
  CopyableId,
} from '../components/page';
import { AdminDataDegradedBanner } from '../components/states/admin-data-degraded-banner';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { describeAdminError } from '../lib/errors/error-view';
import { formatDateTime } from '../lib/format';
import { getAdminRouteMeta } from '../lib/navigation';
import { useAdminAuditEventQuery } from '../lib/audit';
import { statusVariant } from '../lib/status';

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
 * Renders the audit event detail for the `audit-detail` administrative area.
 *
 * @returns Attribution, outcome, correlation, and safe related-entity fields.
 */
export default function AuditDetailRoute() {
  const { eventId = '' } = useParams();
  const query = useAdminAuditEventQuery(eventId || null);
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
        description={event ? `${event.action} (${event.source})` : 'Review a recorded audit event.'}
        metadata={data ? <AdminLastRefreshed refreshedAt={query.dataUpdatedAt} /> : undefined}
        actions={
          <AdminButton asChild variant="outline">
            <Link to="/audit">Back to audit explorer</Link>
          </AdminButton>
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
            <p className="text-xs">
              Reference: <CopyableId value={error.correlationId} label="correlation ID" />
            </p>
          ) : null}
          {error.retryable ? (
            <AdminButton className="mt-4" variant="outline" onClick={refresh}>
              Retry
            </AdminButton>
          ) : null}
        </AdminCard>
      ) : null}
      {event ? (
        <AdminSection title="Event detail">
          <AdminCard title={event.action} description="Recorded audit evidence.">
            <dl className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Source</dt>
                <dd className="mt-1">
                  <Badge variant="neutral">{event.source}</Badge>
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Outcome</dt>
                <dd className="mt-1">
                  <Badge variant={statusVariant(event.outcome)}>{event.outcome}</Badge>
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Actor</dt>
                <dd className="mt-1">
                  <CopyableId value={event.actor} label="actor reference" />
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Occurred at</dt>
                <dd className="mt-1 text-sm">
                  <time dateTime={event.occurredAt}>{formatDateTime(event.occurredAt)}</time>
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Correlation reference</dt>
                <dd className="mt-1">
                  {event.correlationId ? (
                    <CopyableId value={event.correlationId} label="correlation ID" />
                  ) : (
                    'Not recorded'
                  )}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Reason</dt>
                <dd className="mt-1 break-words text-sm">{event.reason ?? 'Not recorded'}</dd>
              </div>
              {event.entityType ? (
                <div className="min-w-0">
                  <dt className="text-xs text-muted-foreground">Entity type</dt>
                  <dd className="mt-1 text-sm">{event.entityType}</dd>
                </div>
              ) : null}
              {event.entityReference ? (
                <div className="min-w-0">
                  <dt className="text-xs text-muted-foreground">Entity reference</dt>
                  <dd className="mt-1">
                    <CopyableId value={event.entityReference} label="entity reference" />
                  </dd>
                </div>
              ) : null}
              {data?.fields.map((field) => (
                <div key={field.key} className="min-w-0">
                  <dt className="text-xs text-muted-foreground">{field.label}</dt>
                  <dd className="mt-1 break-words text-sm">{field.value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-5 border-t pt-4">
              <AdminButton disabled={query.isFetching} variant="outline" onClick={refresh}>
                {query.isFetching ? 'Refreshing…' : 'Refresh record'}
              </AdminButton>
            </div>
          </AdminCard>
        </AdminSection>
      ) : null}
    </AdminPage>
  );
}
