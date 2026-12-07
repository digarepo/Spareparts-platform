/**
 * Provides read-only platform dashboard widgets and degraded-dependency presentation.
 *
 * @remarks
 * - **Scope:** platform-admin dashboard presentation.
 * - **Authority:** validated query data and explicit backend capability boundaries.
 * - **Invariants:** widgets never fabricate missing operational data, never expose tenant/payment record details, and expose loading, empty, and error states explicitly.
 */

import {
  Activity,
  Building2,
  CreditCard,
  HeartPulse,
  Search,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import type { ReactNode } from 'react';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Skeleton } from '@spareparts/ui/components/ui/skeleton';
import { cn } from '@spareparts/ui/lib/utils';

import {
  usePaymentsReliabilityQuery,
  usePlatformHealthSummaryQuery,
  useSearchHealthSummaryQuery,
  useTenantStatusCountsQuery,
} from '../../lib/dashboard';
import { evaluateAdminDataDegradation } from '../../lib/errors/degraded-data';
import { describeAdminError } from '../../lib/errors/error-view';
import { AdminCard } from '../page/admin-card';
import { AdminLastRefreshed } from '../page/admin-last-refreshed';

interface WidgetQueryState<T> {
  data?: T;
  error: unknown;
  isError: boolean;
  isPending: boolean;
  dataUpdatedAt: number;
}

/** One safe degraded-dependency or visibility incident derived from verified dashboard state. */
export interface DashboardIncident {
  id: string;
  title: string;
  description: string;
  severity: 'degraded' | 'unavailable';
}

function WidgetLoading() {
  return (
    <div className="space-y-3" data-slot="dashboard-widget-loading">
      <Skeleton className="h-7 w-24" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-4/5" />
    </div>
  );
}

function WidgetMessage({
  title,
  description,
  tone = 'neutral',
}: {
  title: string;
  description: string;
  tone?: 'neutral' | 'warning' | 'error';
}) {
  return (
    <div
      className={cn(
        'rounded-lg border border-dashed px-3 py-3 text-xs',
        tone === 'neutral' && 'bg-muted/35 text-muted-foreground',
        tone === 'warning' && 'border-warning-border bg-warning text-warning-foreground',
        tone === 'error' && 'border-destructive/25 bg-destructive/10 text-destructive',
      )}
      data-slot="dashboard-widget-message"
    >
      <p className="text-sm font-medium text-foreground">{title}</p>
      <p className="mt-1 leading-5">{description}</p>
    </div>
  );
}

function queryMessage<T>(query: WidgetQueryState<T>): ReactNode | null {
  if (query.isPending) return <WidgetLoading />;
  if (!query.isError) return null;
  const degradation = evaluateAdminDataDegradation(query.error, Boolean(query.data));
  if (query.data && degradation.mode === 'stale') return null;
  const view = describeAdminError(query.error);
  return (
    <WidgetMessage
      title={view.title}
      description={
        view.correlationId
          ? `${view.description} Reference: ${view.correlationId}`
          : view.description
      }
      tone={view.kind === 'network' || view.kind === 'server' ? 'warning' : 'error'}
    />
  );
}

function staleQueryMessage<T>(query: WidgetQueryState<T>): ReactNode | null {
  if (!query.isError || !query.data) return null;
  if (evaluateAdminDataDegradation(query.error, true).mode !== 'stale') return null;
  const view = describeAdminError(query.error);
  return (
    <WidgetMessage
      title="Latest refresh failed"
      description={`${view.description} Previously verified information remains visible and must be treated as stale.`}
      tone="warning"
    />
  );
}

function DashboardWidgetCard({
  title,
  description,
  icon,
  children,
  refreshedAt,
}: {
  title: string;
  description: string;
  icon: ReactNode;
  children: ReactNode;
  refreshedAt?: number;
}) {
  return (
    <AdminCard
      title={title}
      description={description}
      icon={icon}
      footer={refreshedAt ? <AdminLastRefreshed refreshedAt={refreshedAt} /> : undefined}
    >
      {children}
    </AdminCard>
  );
}

function DependencyRow({ label, value }: { label: string; value: string }) {
  const healthy = value === 'ok';
  return (
    <div className="flex min-h-7 items-center justify-between gap-3 border-b border-border/70 py-1.5 last:border-0">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Badge variant={healthy ? 'secondary' : 'destructive'}>
        {healthy ? 'OK' : 'Unavailable'}
      </Badge>
    </div>
  );
}

/**
 * Renders the read-only platform readiness summary reported by the API health boundary.
 *
 * @returns A dashboard widget with loading, error, and verified dependency states.
 */
export function PlatformHealthWidget() {
  const query = usePlatformHealthSummaryQuery();
  const state = queryMessage(query);

  return (
    <DashboardWidgetCard
      title="Platform health"
      description="API readiness and core dependency posture."
      icon={<HeartPulse className="size-3.5" aria-hidden="true" />}
      refreshedAt={query.dataUpdatedAt}
    >
      {state ??
        (query.data ? (
          <div className="space-y-3">
            {staleQueryMessage(query)}
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-muted-foreground">Overall readiness</span>
              <Badge variant={query.data.ok ? 'secondary' : 'destructive'}>
                {query.data.ok ? 'Operational' : 'Degraded'}
              </Badge>
            </div>
            <div>
              <DependencyRow label="PostgreSQL" value={query.data.dependencies.postgres} />
              <DependencyRow label="Redis" value={query.data.dependencies.redis} />
            </div>
          </div>
        ) : null)}
    </DashboardWidgetCard>
  );
}

/**
 * Renders the explicit tenant-status capability boundary without fabricating counts.
 *
 * @returns A dashboard widget explaining missing backend capability when no safe contract exists.
 */
export function TenantStatusWidget() {
  const query = useTenantStatusCountsQuery();
  const state = queryMessage(query);

  return (
    <DashboardWidgetCard
      title="Tenant status"
      description="Platform tenant lifecycle distribution."
      icon={<Building2 className="size-3.5" aria-hidden="true" />}
    >
      {state ?? (
        <WidgetMessage
          title="Backend capability unavailable"
          description={
            query.data?.reason ??
            'Tenant lifecycle status counts are not currently exposed through a platform-safe aggregate backend contract.'
          }
        />
      )}
    </DashboardWidgetCard>
  );
}

/**
 * Renders the explicit privacy-safe payments-reliability capability boundary.
 *
 * @returns A dashboard widget explaining missing backend capability when no safe aggregate exists.
 */
export function PaymentsReliabilityWidget() {
  const query = usePaymentsReliabilityQuery();
  const state = queryMessage(query);

  return (
    <DashboardWidgetCard
      title="Payments reliability"
      description="Aggregated privacy-safe payment posture."
      icon={<CreditCard className="size-3.5" aria-hidden="true" />}
    >
      {state ?? (
        <WidgetMessage
          title="Backend capability unavailable"
          description={
            query.data?.reason ??
            'Privacy-safe aggregated payment reliability metrics are not currently exposed.'
          }
        />
      )}
    </DashboardWidgetCard>
  );
}

/**
 * Renders the read-only platform search index health summary.
 *
 * @returns A dashboard widget with loading, empty, error, warning, and verified index states.
 */
export function SearchHealthWidget() {
  const query = useSearchHealthSummaryQuery();
  const state = queryMessage(query);
  const indexes = query.data?.indexes ?? [];
  const activeCount = indexes.filter((index) => index.active).length;
  const buildingCount = indexes.filter((index) => index.rebuildState === 'building').length;
  const failedCount = indexes.filter((index) => index.rebuildState === 'failed').length;

  return (
    <DashboardWidgetCard
      title="Search health"
      description="Platform search index and dependency posture."
      icon={<Search className="size-3.5" aria-hidden="true" />}
      refreshedAt={query.dataUpdatedAt}
    >
      {state ?? (
        <div className="space-y-3">
          {staleQueryMessage(query)}
          {indexes.length === 0 ? (
            <WidgetMessage
              title="No search indexes reported"
              description="The backend returned no platform search index metadata. No index state is inferred."
            />
          ) : (
            <dl className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-muted/45 p-2">
                <dt className="text-xs text-muted-foreground">Active</dt>
                <dd className="text-base font-semibold">{activeCount}</dd>
              </div>
              <div className="rounded-lg bg-muted/45 p-2">
                <dt className="text-xs text-muted-foreground">Building</dt>
                <dd className="text-base font-semibold">{buildingCount}</dd>
              </div>
              <div className="rounded-lg bg-muted/45 p-2">
                <dt className="text-xs text-muted-foreground">Failed</dt>
                <dd className="text-base font-semibold">{failedCount}</dd>
              </div>
            </dl>
          )}
          {query.data?.warnings.length ? (
            <WidgetMessage
              title="Search dependency warning"
              description={`Warnings reported: ${query.data.warnings.join(', ')}`}
              tone="warning"
            />
          ) : null}
        </div>
      )}
    </DashboardWidgetCard>
  );
}

/**
 * Derives currently visible degraded-dependency incidents from verified widget state.
 *
 * @returns Incident rows and a pending indicator shared by the widget and page banner.
 */
export function useDashboardIncidents() {
  const platformHealth = usePlatformHealthSummaryQuery();
  const searchHealth = useSearchHealthSummaryQuery();
  const incidents: DashboardIncident[] = [];

  const platformDegradation = platformHealth.isError
    ? evaluateAdminDataDegradation(platformHealth.error, Boolean(platformHealth.data))
    : { mode: 'none' as const };

  if (platformHealth.isError && (!platformHealth.data || platformDegradation.mode === 'hidden')) {
    const view = describeAdminError(platformHealth.error);
    incidents.push({
      id: 'platform-readiness-unavailable',
      title: 'Platform readiness unavailable',
      description: view.description,
      severity: 'unavailable',
    });
  }

  if (platformHealth.isError && platformHealth.data && platformDegradation.mode === 'stale') {
    incidents.push({
      id: 'platform-readiness-stale',
      title: 'Platform readiness refresh failed',
      description:
        'Previously verified readiness remains visible, but the current dependency posture is uncertain.',
      severity: 'degraded',
    });
  }

  if (platformHealth.data) {
    for (const [dependency, status] of Object.entries(platformHealth.data.dependencies)) {
      if (status !== 'unavailable') continue;
      incidents.push({
        id: `dependency-${dependency}`,
        title: `${dependency === 'postgres' ? 'PostgreSQL' : 'Redis'} degraded`,
        description: 'The API readiness boundary reports this dependency as unavailable.',
        severity: 'degraded',
      });
    }
  }

  if (searchHealth.data?.warnings.includes('elasticsearch_unavailable')) {
    incidents.push({
      id: 'elasticsearch-unavailable',
      title: 'Elasticsearch degraded',
      description: 'The platform search health boundary reports Elasticsearch as unavailable.',
      severity: 'degraded',
    });
  }

  return {
    incidents,
    isPending: platformHealth.isPending || searchHealth.isPending,
  };
}

/**
 * Renders current degraded-dependency and observability incidents without inventing incident history.
 *
 * @returns A dashboard widget containing current verified signals or an explicit empty state.
 */
export function IncidentsWidget() {
  const { incidents, isPending } = useDashboardIncidents();

  return (
    <DashboardWidgetCard
      title="Incidents"
      description="Current degraded dependencies visible to this client."
      icon={<TriangleAlert className="size-3.5" aria-hidden="true" />}
    >
      {isPending ? (
        <WidgetLoading />
      ) : incidents.length === 0 ? (
        <WidgetMessage
          title="No degraded dependencies reported"
          description="Current health and search signals do not report a degraded dependency. Historical incident aggregation is not currently exposed by the backend."
        />
      ) : (
        <ul className="space-y-2">
          {incidents.map((incident) => (
            <li className="rounded-lg border bg-muted/35 px-3 py-2" key={incident.id}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium">{incident.title}</p>
                  <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                    {incident.description}
                  </p>
                </div>
                <Badge variant={incident.severity === 'degraded' ? 'secondary' : 'destructive'}>
                  {incident.severity}
                </Badge>
              </div>
            </li>
          ))}
        </ul>
      )}
    </DashboardWidgetCard>
  );
}

/**
 * Renders the compact operational assurance card for the read-only dashboard.
 *
 * @returns A static governance boundary card with no mutation actions.
 */
export function DashboardAssuranceWidget() {
  return (
    <DashboardWidgetCard
      title="Governance boundary"
      description="This dashboard is read-only and platform-scoped."
      icon={<ShieldCheck className="size-3.5" aria-hidden="true" />}
    >
      <div className="flex items-start gap-3 text-xs leading-5 text-muted-foreground">
        <Activity className="mt-1 size-3.5 shrink-0" aria-hidden="true" />
        <p>
          No tenant business operations or mutation actions are available from this surface.
          Governed actions remain in their dedicated route boundaries.
        </p>
      </div>
    </DashboardWidgetCard>
  );
}
