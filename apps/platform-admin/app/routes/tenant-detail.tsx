/**
 * Defines the read-only platform tenant detail route.
 *
 * @remarks
 * - **Scope:** platform-admin tenant observability.
 * - **Authority:** validated read-only tenant-detail API responses.
 * - **Invariants:** no tenant business operations, no customer PII, and unavailable data is never fabricated.
 */

import { Activity, Building2, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { Link, useParams } from 'react-router';

import { Badge, Button, Skeleton } from '@spareparts/ui';

import type { Route } from './+types/tenant-detail';

import {
  AdminBreadcrumbs,
  AdminCard,
  AdminLastRefreshed,
  AdminPage,
  AdminPageHeader,
  AdminSection,
} from '../components/page';
import { AdminDataDegradedBanner } from '../components/states/admin-data-degraded-banner';
import { DegradedDataBanner } from '../components/states/degraded-data-banner';
import { formatAuditTimestamp, toAuditIsoTimestamp } from '../lib/audit';
import { describeAdminError } from '../lib/errors/error-view';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { getAdminBreadcrumbsForRoute, getAdminRouteMeta } from '../lib/navigation';
import { createAdminPrefetchLoader } from '../lib/query/prefetch';
import { adminTenantDetailQueryOptions, useAdminTenantDetailQuery } from '../lib/tenants';

/**
 * Provides conservative document metadata for the `tenant-detail` route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('tenant-detail');
}

/** Warms up the current tenant detail query without hiding guarded failures behind a loader error. */
export const clientLoader = createAdminPrefetchLoader((args) => {
  const tenantId = args.params.tenantId;
  return tenantId ? { warmup: [adminTenantDetailQueryOptions(tenantId)] } : { warmup: [] };
});

/**
 * Formats a lifecycle status for consistent human-readable presentation.
 *
 * @param status - Machine lifecycle status returned by the validated API contract.
 * @returns A title-cased status label without hiding unfamiliar values.
 */
function formatTenantStatusLabel(status: string) {
  const normalized = status.trim().replace(/[-_]+/g, ' ');
  return normalized ? normalized.replace(/\b\w/g, (letter) => letter.toUpperCase()) : 'Unknown';
}

/**
 * Renders one non-sensitive metadata term and value.
 *
 * @param props - Component props.
 * @param props.label - Metadata term.
 * @param props.value - Platform-safe metadata value.
 * @returns A metadata definition item.
 */
function DetailItem({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm font-medium break-words">{value}</dd>
    </div>
  );
}

/**
 * Renders a UTC timestamp with machine-readable datetime metadata.
 *
 * @param props - Component props.
 * @param props.value - Timestamp returned by the validated API envelope.
 * @returns A semantic time element, or explicit unavailable copy for invalid input.
 */
function TimestampValue({ value }: { value: string }) {
  const iso = toAuditIsoTimestamp(value);
  const label = formatAuditTimestamp(value);
  if (!iso || !label) return <span className="text-muted-foreground">Not available</span>;
  return <time dateTime={iso}>{label}</time>;
}

/**
 * Renders one aggregate-only operational count.
 *
 * @param props - Component props.
 * @param props.label - Platform-safe count label.
 * @param props.value - Count value; `null` means unavailable rather than zero.
 * @returns A responsive aggregate stat card.
 */
function StatCard({ label, value }: { label: string; value: number | null }) {
  const unavailable = value === null;

  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p
        className={
          unavailable
            ? 'mt-2 text-sm font-medium text-muted-foreground'
            : 'mt-2 text-2xl font-semibold tracking-tight'
        }
      >
        {unavailable ? 'Unavailable' : value.toLocaleString()}
      </p>
      {unavailable ? (
        <p className="mt-1 text-xs leading-5 text-muted-foreground">Not reported.</p>
      ) : null}
    </div>
  );
}

/**
 * Renders the read-only platform tenant detail page.
 *
 * @returns Aggregate-only tenant metadata, governance posture, stats, and audit navigation.
 */
export default function TenantDetailRoute() {
  const { tenantId = '' } = useParams();
  const query = useAdminTenantDetailQuery(tenantId);
  const detail = query.data;
  const degradation = evaluateAdminDataDegradation(
    query.isError ? query.error : undefined,
    Boolean(detail),
  );
  const errorView = query.isError && !detail ? describeAdminError(query.error) : undefined;
  const statValues = detail ? Object.values(detail.stats) : [];
  const hasUnavailableStats = statValues.some((value) => value === null);
  const hasAvailableStats = statValues.some((value) => value !== null);
  const showHeaderRefresh = !errorView && degradation.mode !== 'stale' && !hasUnavailableStats;

  return (
    <AdminPage>
      <AdminBreadcrumbs items={getAdminBreadcrumbsForRoute('tenant-detail')} />
      <AdminPageHeader
        eyebrow="Platform administration"
        title={detail?.tenant.name ?? 'Tenant detail'}
        description="Read-only governance posture and aggregate operational context. Customer records, credentials, and tenant operations are intentionally excluded."
        metadata={
          <>
            <Badge variant="secondary">Read-only</Badge>
            {detail ? (
              <Badge variant={detail.tenant.status === 'suspended' ? 'destructive' : 'secondary'}>
                {formatTenantStatusLabel(detail.tenant.status)}
              </Badge>
            ) : null}
            <AdminLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />
          </>
        }
        actions={
          showHeaderRefresh ? (
            <Button
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
              type="button"
              variant="outline"
            >
              <RefreshCw
                aria-hidden="true"
                className={query.isFetching ? 'animate-spin' : undefined}
              />
              {query.isFetching ? 'Refreshing…' : 'Refresh'}
            </Button>
          ) : undefined
        }
      />

      {degradation.mode === 'stale' ? (
        <AdminDataDegradedBanner
          degradation={degradation}
          dataUpdatedAt={query.dataUpdatedAt}
          onRetry={() => void query.refetch()}
        />
      ) : null}

      {query.isPending && !detail ? (
        <div className="space-y-6" role="status" aria-label="Loading tenant detail">
          <span className="sr-only">Loading tenant detail</span>
          <div className="grid gap-4 xl:grid-cols-2">
            <Skeleton className="h-56" />
            <Skeleton className="h-56" />
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-24" />
            ))}
          </div>
          <Skeleton className="h-36" />
        </div>
      ) : null}

      {errorView ? (
        <AdminSection
          title="Tenant detail unavailable"
          description="No replacement or guessed tenant information is shown."
        >
          <AdminCard
            title={errorView.title}
            description={errorView.description}
            icon={<Building2 aria-hidden="true" />}
          >
            {errorView.correlationId ? (
              <p className="font-mono text-xs break-all">Reference: {errorView.correlationId}</p>
            ) : null}
            {errorView.retryable ? (
              <Button
                className="mt-4 min-h-11"
                onClick={() => void query.refetch()}
                type="button"
                variant="outline"
              >
                Retry
              </Button>
            ) : null}
          </AdminCard>
        </AdminSection>
      ) : null}

      {detail ? (
        <>
          <div className="grid gap-4 xl:grid-cols-2">
            <AdminSection
              title="Tenant metadata"
              description="Platform-safe tenant identity and lifecycle metadata."
            >
              <AdminCard
                icon={<Building2 aria-hidden="true" />}
                title="Registry metadata"
                description="Non-sensitive tenant identity and lifecycle facts."
              >
                <dl className="grid gap-4 sm:grid-cols-2">
                  <DetailItem
                    label="Tenant ID"
                    value={<code className="font-mono text-xs">{detail.tenant.id}</code>}
                  />
                  <DetailItem
                    label="Lifecycle status"
                    value={formatTenantStatusLabel(detail.tenant.status)}
                  />
                  <DetailItem
                    label="Created at"
                    value={<TimestampValue value={detail.tenant.createdAt} />}
                  />
                  <DetailItem
                    label="Updated at"
                    value={<TimestampValue value={detail.tenant.updatedAt} />}
                  />
                </dl>
              </AdminCard>
            </AdminSection>

            <AdminSection
              title="Status and governance"
              description="Current platform-governed posture without tenant operational controls."
            >
              <AdminCard
                icon={<ShieldCheck aria-hidden="true" />}
                title="Governance posture"
                description="Lifecycle status is platform metadata; no tenant business state is mutated here."
              >
                {detail.governance.flags.length ? (
                  <div className="flex flex-wrap gap-2">
                    {detail.governance.flags.map((flag) => (
                      <Badge key={flag} variant="destructive">
                        {formatTenantStatusLabel(flag)}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    No additional governance flags are currently recorded for this tenant.
                  </p>
                )}
              </AdminCard>
            </AdminSection>
          </div>

          <AdminSection
            title="Aggregate operational stats"
            description="Counts only. Customer identities, order details, payment details, and tenant business records are not exposed."
            banner={
              hasUnavailableStats ? (
                <DegradedDataBanner
                  kind="partial"
                  title={
                    hasAvailableStats
                      ? 'Some aggregate stats are unavailable'
                      : 'Aggregate stats are unavailable'
                  }
                  description={
                    hasAvailableStats
                      ? 'Available counts are shown as reported. Unavailable counts are labeled explicitly and are never replaced with zero or guessed values.'
                      : 'Counts are not currently reported for this tenant. Missing counts are labeled explicitly and are never replaced with zero or guessed values.'
                  }
                  action={
                    degradation.mode === 'stale' ? undefined : (
                      <Button
                        className="min-h-11 w-full px-4 whitespace-normal sm:w-auto"
                        disabled={query.isFetching}
                        onClick={() => void query.refetch()}
                        type="button"
                        variant="outline"
                      >
                        Retry stats
                      </Button>
                    )
                  }
                />
              ) : undefined
            }
          >
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <StatCard label="Products" value={detail.stats.products} />
              <StatCard label="Published products" value={detail.stats.publishedProducts} />
              <StatCard label="Orders" value={detail.stats.orders} />
              <StatCard label="Payments" value={detail.stats.payments} />
              <StatCard label="Memberships" value={detail.stats.memberships} />
              <StatCard label="Search configurations" value={detail.stats.searchConfigurations} />
            </div>
          </AdminSection>

          <AdminSection
            title="Related audit events"
            description="Continue in the audit explorer with this tenant identifier as the starting filter."
          >
            <AdminCard
              icon={<Activity aria-hidden="true" />}
              title="Tenant audit trail"
              description="Audit visibility remains read-only and permission-gated."
            >
              <Button asChild className="min-h-11 w-full sm:w-auto" variant="outline">
                <Link to={`/audit?tenant_id=${encodeURIComponent(detail.tenant.id)}`}>
                  <Search aria-hidden="true" /> Open filtered audit explorer
                </Link>
              </Button>
            </AdminCard>
          </AdminSection>
        </>
      ) : null}
    </AdminPage>
  );
}
