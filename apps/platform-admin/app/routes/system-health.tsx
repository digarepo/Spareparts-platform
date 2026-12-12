/**
 * Defines the guarded `system-health` admin route module.
 *
 * @remarks
 * Read-only dependency posture aggregated by the API boundary. Every
 * dependency reports an explicit status; degraded and unavailable states are
 * always visible, never silently assumed healthy.
 */

import type { Route } from './+types/system-health';

import { RefreshCw } from 'lucide-react';
import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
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
import { usePlatformAuth } from '../lib/auth/platform-auth-context';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { describeAdminError } from '../lib/errors/error-view';
import { formatDateTime } from '../lib/format';
import { getAdminRouteMeta } from '../lib/navigation';
import { statusVariant } from '../lib/status';
import { SYSTEM_HEALTH_PERMISSION, useSystemHealthQuery } from '../lib/system-health';

/**
 * Provides conservative document metadata for the `system-health` route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('system-health');
}

const STATUS_LABELS: Record<string, string> = {
  ok: 'Operational',
  degraded: 'Degraded',
  unavailable: 'Unavailable',
  unknown: 'Unknown',
};

/**
 * Renders the read-only dependency health surface for the `system-health` route.
 *
 * @returns Dependency status cards with timestamps and explicit degraded states.
 */
export default function SystemHealthRoute() {
  const { state } = usePlatformAuth();
  const canView =
    state.status === 'authenticated' && state.user.permissions.includes(SYSTEM_HEALTH_PERMISSION);
  const query = useSystemHealthQuery(canView);
  const degradation = evaluateAdminDataDegradation(
    query.isError ? query.error : undefined,
    Boolean(query.data),
  );
  const data = degradation.mode === 'hidden' ? undefined : query.data;
  const error = query.isError && !data ? describeAdminError(query.error) : undefined;
  const refresh = () => void query.refetch();

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Platform administration"
        title="System health"
        description="Current status of the services the platform depends on."
        metadata={
          <>
            <Badge variant="secondary">Read-only</Badge>
            {data ? (
              <>
                <Badge variant={statusVariant(data.overall)}>
                  {STATUS_LABELS[data.overall] ?? data.overall}
                </Badge>
                <AdminLastRefreshed refreshedAt={query.dataUpdatedAt} />
              </>
            ) : null}
          </>
        }
        actions={
          degradation.mode !== 'hidden' ? (
            <AdminButton
              disabled={query.isFetching}
              onClick={refresh}
              type="button"
              variant="outline"
            >
              <RefreshCw
                aria-hidden="true"
                className={query.isFetching ? 'animate-spin' : undefined}
              />
              {query.isFetching ? 'Checking…' : 'Check again'}
            </AdminButton>
          ) : undefined
        }
      />
      {degradation.mode === 'stale' ? (
        <AdminDataDegradedBanner
          degradation={degradation}
          dataUpdatedAt={query.dataUpdatedAt}
          onRetry={refresh}
        />
      ) : null}

      <AdminSection title="Dependencies">
        {query.isPending && !data ? (
          <div className="grid gap-3 sm:grid-cols-2" role="status">
            <span className="sr-only">Checking dependency health</span>
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </div>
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
        {data ? (
          <ul className="grid gap-3 sm:grid-cols-2" aria-label="Dependency health">
            {data.dependencies.map((dependency) => (
              <li key={dependency.id}>
                <AdminCard title={dependency.label}>
                  <div className="flex items-center justify-between gap-3">
                    <Badge variant={statusVariant(dependency.status)}>
                      {STATUS_LABELS[dependency.status] ?? dependency.status}
                    </Badge>
                  </div>
                  {dependency.detail ? (
                    <p className="mt-3 text-xs text-muted-foreground">{dependency.detail}</p>
                  ) : null}
                </AdminCard>
              </li>
            ))}
          </ul>
        ) : null}
        {data ? (
          <p className="mt-4 text-xs text-muted-foreground">
            Last checked <time dateTime={data.checkedAt}>{formatDateTime(data.checkedAt)}</time> (
            <ActivityTimestamp value={data.checkedAt} />)
          </p>
        ) : null}
      </AdminSection>
    </AdminPage>
  );
}
