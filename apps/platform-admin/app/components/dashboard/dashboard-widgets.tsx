/**
 * Provides read-only platform dashboard widgets and degraded-dependency presentation.
 *
 * @remarks
 * - **Scope:** platform-admin dashboard presentation.
 * - **Authority:** validated query data and explicit backend capability boundaries.
 * - **Invariants:** widgets never fabricate missing operational data, never expose tenant/payment record details, and expose loading, empty, and error states explicitly.
 */

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  XAxis,
  YAxis,
} from 'recharts';

import {
  Activity,
  Building2,
  CreditCard,
  HeartPulse,
  Search,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@spareparts/ui/components/ui/chart';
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
import { formatDate, formatMoney } from '../../lib/format';
import { AdminButton } from '../page/admin-button';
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
      <Badge variant={healthy ? 'success' : 'destructive'}>{healthy ? 'OK' : 'Unavailable'}</Badge>
    </div>
  );
}

function DrilldownLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <AdminButton asChild variant="link" size="sm" className="h-auto min-h-11 px-0 sm:min-h-7">
      <Link to={to}>{children}</Link>
    </AdminButton>
  );
}

interface DistributionRow {
  key: string;
  label: string;
  count: number;
}

function chartLabel(value: string): string {
  return value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function CompactDistributionChart({
  rows,
  color,
  emptyMessage,
}: {
  rows: DistributionRow[];
  color: string;
  emptyMessage: string;
}) {
  const config = { count: { label: 'Count', color } } satisfies ChartConfig;
  const visibleRows = rows.filter((row) => row.count > 0);

  if (visibleRows.length === 0) {
    return <WidgetMessage title="No activity" description={emptyMessage} />;
  }

  return (
    <>
      <ChartContainer config={config} className="h-36 w-full">
        <BarChart
          accessibilityLayer
          data={visibleRows}
          layout="vertical"
          margin={{ left: 4, right: 8, top: 2, bottom: 2 }}
        >
          <XAxis type="number" hide allowDecimals={false} />
          <YAxis
            type="category"
            dataKey="label"
            width={96}
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 11 }}
          />
          <ChartTooltip content={<ChartTooltipContent hideLabel />} />
          <Bar dataKey="count" name="Count" fill="var(--color-count)" radius={[0, 4, 4, 0]} />
        </BarChart>
      </ChartContainer>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {visibleRows.map((row) => (
          <li key={row.key}>
            {row.label}:{' '}
            <span className="font-medium text-foreground tabular-nums">{row.count}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function formatUtcAxisDate(date: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${date}T00:00:00.000Z`));
}

function TenantCreationChart({ points }: { points: Array<{ date: string; count: number }> }) {
  const config = { count: { label: 'New tenants', color: 'var(--chart-2)' } } satisfies ChartConfig;
  const total = points.reduce((sum, point) => sum + point.count, 0);

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <p className="text-xs font-medium text-muted-foreground">Created in the last 30 days</p>
        <p className="text-sm font-semibold tabular-nums">{total}</p>
      </div>
      <ChartContainer config={config} className="h-36 w-full">
        <AreaChart accessibilityLayer data={points} margin={{ left: 0, right: 6 }}>
          <defs>
            <linearGradient id="tenant-creation" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="var(--color-count)" stopOpacity={0.34} />
              <stop offset="95%" stopColor="var(--color-count)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={formatUtcAxisDate}
            tickLine={false}
            axisLine={false}
            minTickGap={36}
          />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={24} />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(label) => formatDate(String(label)) ?? String(label)}
              />
            }
          />
          <Area
            dataKey="count"
            name="New tenants"
            type="monotone"
            stroke="var(--color-count)"
            fill="url(#tenant-creation)"
            strokeWidth={2}
          />
        </AreaChart>
      </ChartContainer>
      <p className="sr-only">
        Tenant creation trend totals {total} across the displayed thirty UTC calendar days.
      </p>
    </div>
  );
}

const PAYMENT_STATUS_CHART_CONFIG = {
  succeeded: { label: 'Succeeded', color: 'var(--status-success)' },
  processing: { label: 'Processing', color: 'var(--chart-2)' },
  pending: { label: 'Pending', color: 'var(--chart-3)' },
  authorized: { label: 'Authorized', color: 'var(--chart-4)' },
  held: { label: 'Held', color: 'var(--chart-5)' },
  failed: { label: 'Failed', color: 'var(--destructive)' },
  expired: { label: 'Expired', color: 'var(--chart-2)' },
  cancelled: { label: 'Cancelled', color: 'var(--chart-3)' },
  refunded: { label: 'Refunded', color: 'var(--chart-4)' },
} satisfies ChartConfig;

function PaymentStatusDonut({ rows }: { rows: DistributionRow[] }) {
  const visibleRows = rows.filter((row) => row.count > 0);
  const total = visibleRows.reduce((sum, row) => sum + row.count, 0);

  if (total === 0) {
    return (
      <WidgetMessage
        title="No payments"
        description="No payment records are included in this aggregate window."
      />
    );
  }

  return (
    <div className="relative">
      <ChartContainer config={PAYMENT_STATUS_CHART_CONFIG} className="mx-auto h-40 max-w-56">
        <PieChart accessibilityLayer>
          <ChartTooltip content={<ChartTooltipContent hideLabel />} />
          <Pie
            data={visibleRows}
            dataKey="count"
            nameKey="label"
            innerRadius="66%"
            outerRadius="94%"
            strokeWidth={1}
          >
            {visibleRows.map((row) => (
              <Cell key={row.key} fill={`var(--color-${row.key})`} />
            ))}
          </Pie>
        </PieChart>
      </ChartContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xl font-semibold tabular-nums">{total}</span>
        <span className="text-xs text-muted-foreground">payments</span>
      </div>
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
              <Badge variant={query.data.ok ? 'success' : 'destructive'}>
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
 * Renders privacy-safe platform tenant lifecycle distribution and creation trends.
 *
 * @returns A dashboard widget backed by aggregate-only tenant metrics.
 */
export function TenantStatusWidget() {
  const query = useTenantStatusCountsQuery();
  const state = queryMessage(query);
  const statusOrder = ['active', 'pending', 'suspended', 'rejected'];
  const counts = new Map<string, number>(
    query.data?.byStatus.map((row) => [row.status, row.count]) ?? [],
  );
  const lifecycleRows = statusOrder.map((status) => ({
    key: status,
    label: chartLabel(status),
    count: counts.get(status) ?? 0,
  }));

  return (
    <DashboardWidgetCard
      title="Tenant lifecycle"
      description="Aggregate tenant distribution and thirty-day creation trend."
      icon={<Building2 className="size-3.5" aria-hidden="true" />}
      refreshedAt={query.dataUpdatedAt}
    >
      {state ??
        (query.data ? (
          <div className="space-y-4">
            {staleQueryMessage(query)}
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-xs text-muted-foreground">Total tenants</span>
              <span className="text-xl font-semibold tabular-nums">{query.data.total}</span>
            </div>
            <CompactDistributionChart
              rows={lifecycleRows}
              color="var(--chart-1)"
              emptyMessage="No tenant lifecycle rows are included in the aggregate response."
            />
            <TenantCreationChart points={query.data.createdLast30d} />
            <div>
              <DrilldownLink to="/tenants">Review tenant directory</DrilldownLink>
            </div>
          </div>
        ) : null)}
    </DashboardWidgetCard>
  );
}

/**
 * Renders privacy-safe aggregate payment status, provider, volume, and webhook posture.
 *
 * @returns A dashboard widget backed by bounded payment metrics.
 */
export function PaymentsReliabilityWidget() {
  const [windowOption, setWindowOption] = useState<'24h' | '7d' | '30d'>('7d');
  const query = usePaymentsReliabilityQuery(windowOption);
  const state = queryMessage(query);
  const statusRows =
    query.data?.payments.byStatus.map((row) => ({
      key: row.status,
      label: chartLabel(row.status),
      count: row.count,
    })) ?? [];
  const providerRows =
    query.data?.payments.byProvider.map((row) => ({
      key: row.provider,
      label: chartLabel(row.provider),
      count: row.count,
    })) ?? [];
  const eventRows =
    query.data?.providerEvents.byProcessingStatus.map((row) => ({
      key: row.status,
      label: chartLabel(row.status),
      count: row.count,
    })) ?? [];

  return (
    <DashboardWidgetCard
      title="Payments reliability"
      description="Aggregate payment outcomes, providers, volume, and provider-event processing."
      icon={<CreditCard className="size-3.5" aria-hidden="true" />}
      refreshedAt={query.dataUpdatedAt}
    >
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Payment metrics window">
        {(['24h', '7d', '30d'] as const).map((option) => (
          <AdminButton
            key={option}
            type="button"
            size="sm"
            variant={windowOption === option ? 'secondary' : 'outline'}
            aria-pressed={windowOption === option}
            onClick={() => setWindowOption(option)}
          >
            {option === '24h' ? '24 hours' : option === '7d' ? '7 days' : '30 days'}
          </AdminButton>
        ))}
      </div>
      {state ??
        (query.data ? (
          <div className="space-y-4">
            {staleQueryMessage(query)}
            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground">
                Payment status distribution
              </p>
              <PaymentStatusDonut rows={statusRows} />
              <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {statusRows
                  .filter((row) => row.count > 0)
                  .map((row) => (
                    <li key={row.key}>
                      {row.label}:{' '}
                      <span className="font-medium text-foreground tabular-nums">{row.count}</span>
                    </li>
                  ))}
              </ul>
            </div>
            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground">
                Provider distribution
              </p>
              <CompactDistributionChart
                rows={providerRows}
                color="var(--chart-2)"
                emptyMessage="No provider payment activity is included in this window."
              />
            </div>
            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground">
                Provider-event processing
              </p>
              <CompactDistributionChart
                rows={eventRows}
                color="var(--chart-4)"
                emptyMessage="No provider events are included in this window."
              />
            </div>
            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground">
                Succeeded volume by currency
              </p>
              {query.data.succeededByCurrency.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No succeeded payment volume in this window.
                </p>
              ) : (
                <ul className="space-y-1 text-xs">
                  {query.data.succeededByCurrency.map((row) => (
                    <li key={row.currency} className="flex items-baseline justify-between gap-3">
                      <span className="text-muted-foreground">
                        {row.currency} ({row.count} payments)
                      </span>
                      <span className="font-medium tabular-nums">
                        {formatMoney(row.amount, row.currency)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <DrilldownLink to="/payments">Review payment observability</DrilldownLink>
            </div>
          </div>
        ) : null)}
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
          {indexes.length === 0 && query.data?.provider === 'postgres' ? (
            <WidgetMessage
              title="PostgreSQL search provider active"
              description="Search reads live product records directly. There is no separate index to build or monitor."
            />
          ) : null}
          {indexes.length === 0 && query.data?.provider === 'elasticsearch' ? (
            <WidgetMessage
              title="No search indexes reported"
              description="The backend returned no platform search index metadata. No index state is inferred."
            />
          ) : null}
          {indexes.length > 0 ? (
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
          ) : null}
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

  if (
    searchHealth.data?.warnings.includes('elasticsearch_unavailable') ||
    searchHealth.data?.warnings.includes('postgres_unavailable')
  ) {
    const provider = searchHealth.data.warnings.includes('postgres_unavailable')
      ? 'PostgreSQL search store'
      : 'Elasticsearch';
    incidents.push({
      id: 'search-backend-unavailable',
      title: `${provider} degraded`,
      description: `The platform search health boundary reports ${provider} as unavailable.`,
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
                <Badge variant={incident.severity === 'degraded' ? 'warning' : 'destructive'}>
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
