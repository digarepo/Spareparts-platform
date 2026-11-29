/**
 * Defines the platform tenant detail and governance route.
 *
 * @remarks
 * - **Scope:** platform-admin tenant observability and governance controls.
 * - **Authority:** validated tenant-detail and governance mutation API responses.
 * - **Invariants:** tenant business records are never mutated, no customer PII is exposed, and unavailable data is never fabricated.
 */

import { useState } from 'react';
import {
  Activity,
  Building2,
  CircleCheck,
  Flag,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
  ShieldCheck,
} from 'lucide-react';
import { Link, useParams } from 'react-router';

import {
  Badge,
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Textarea,
} from '@spareparts/ui';

import type { Route } from './+types/tenant-detail';

import {
  AdminBreadcrumbs,
  AdminCard,
  AdminLastRefreshed,
  AdminPage,
  AdminPageHeader,
  AdminSection,
} from '../components/page';
import {
  GovernanceActionDialog,
  type GovernanceActionOutcome,
} from '../components/governance/governance-action-dialog';
import { AdminDataDegradedBanner } from '../components/states/admin-data-degraded-banner';
import { DegradedDataBanner } from '../components/states/degraded-data-banner';
import { ApiError } from '../lib/api';
import { formatAuditTimestamp, toAuditIsoTimestamp } from '../lib/audit';
import { can, usePlatformAuth } from '../lib/auth';
import { describeAdminError } from '../lib/errors/error-view';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { getAdminBreadcrumbsForRoute, getAdminRouteMeta } from '../lib/navigation';
import { createAdminPrefetchLoader } from '../lib/query/prefetch';
import {
  adminTenantDetailQueryOptions,
  adminTenantGovernanceFlagOptions,
  useAdminTenantDetailQuery,
  useAdminTenantGovernanceFlagMutation,
  useAdminTenantStatusMutation,
  type AdminTenantGovernanceFlagCode,
} from '../lib/tenants';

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
      <dd className="mt-1 text-xs font-medium break-words">{value}</dd>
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
type TenantGovernanceAction = 'suspend' | 'reinstate';
type TenantGovernanceFlagAction =
  | { mode: 'add' }
  | { mode: 'remove'; flag: AdminTenantGovernanceFlagCode };

function governanceFailureOutcome(error: unknown): GovernanceActionOutcome {
  if (error instanceof ApiError) {
    const description =
      error.status === 403
        ? 'Your platform account does not have the required tenant action permission.'
        : error.status === 404
          ? 'The tenant could not be found. Refresh the detail before retrying.'
          : error.status === 409
            ? 'The tenant status changed before this action completed. Refresh the detail and review the current state.'
            : 'The tenant lifecycle could not be updated. No tenant business state was changed.';
    return {
      status: 'error',
      title: 'Tenant update failed',
      description,
      correlationId: error.correlationId,
    };
  }
  return {
    status: 'error',
    title: 'Tenant update failed',
    description: 'The request could not be completed. No tenant business state was changed.',
  };
}

function governanceFlagFailureOutcome(error: unknown): GovernanceActionOutcome {
  if (error instanceof ApiError) {
    const description =
      error.status === 403
        ? 'Your platform account does not have the required tenant action permission.'
        : error.status === 404
          ? 'The tenant could not be found. Refresh the detail before retrying.'
          : error.status === 409
            ? 'The tenant flags changed before this action completed. Refresh the detail and review the current state.'
            : 'The governance flag could not be updated. No tenant business state was changed.';
    return {
      status: 'error',
      title: 'Flag update failed',
      description,
      correlationId: error.correlationId,
    };
  }
  return {
    status: 'error',
    title: 'Flag update failed',
    description: 'The request could not be completed. No tenant business state was changed.',
  };
}

function StatCard({ label, value }: { label: string; value: number | null }) {
  const unavailable = value === null;

  return (
    <div className="rounded-xl border bg-card p-3">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p
        className={
          unavailable
            ? 'mt-2 text-xs font-medium text-muted-foreground'
            : 'mt-2 text-lg font-semibold tracking-tight'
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
 * Renders the platform tenant detail and lifecycle-governance page.
 *
 * @returns Aggregate-only tenant metadata, governance posture, stats, and audit navigation.
 */
export default function TenantDetailRoute() {
  const { tenantId = '' } = useParams();
  const { state: authState } = usePlatformAuth();
  const query = useAdminTenantDetailQuery(tenantId);
  const mutation = useAdminTenantStatusMutation(tenantId);
  const flagMutation = useAdminTenantGovernanceFlagMutation(tenantId);
  const [governanceAction, setGovernanceAction] = useState<TenantGovernanceAction | null>(null);
  const [governanceReason, setGovernanceReason] = useState('');
  const [governanceOutcome, setGovernanceOutcome] = useState<GovernanceActionOutcome | null>(null);
  const [flagAction, setFlagAction] = useState<TenantGovernanceFlagAction | null>(null);
  const [flagCode, setFlagCode] = useState<AdminTenantGovernanceFlagCode>('manual_review');
  const [flagReason, setFlagReason] = useState('');
  const [flagOutcome, setFlagOutcome] = useState<GovernanceActionOutcome | null>(null);
  const detail = query.data;
  const canGovernTenants =
    authState.status === 'authenticated' && can(authState.user.permissions, 'act', 'tenants');
  const activeFlagCodes = new Set(detail?.governance.flags.map((flag) => flag.code) ?? []);
  const availableFlagOptions = adminTenantGovernanceFlagOptions.filter(
    (code) => !activeFlagCodes.has(code),
  );
  const selectedFlagCode = flagAction?.mode === 'add' ? flagCode : flagAction?.flag;
  const nextStatus = governanceAction === 'suspend' ? 'suspended' : 'active';
  const governanceReasonValid = governanceReason.trim().length >= 8;
  const flagReasonValid = flagReason.trim().length >= 8;
  const degradation = evaluateAdminDataDegradation(
    query.isError ? query.error : undefined,
    Boolean(detail),
  );
  const errorView = query.isError && !detail ? describeAdminError(query.error) : undefined;
  const statValues = detail ? Object.values(detail.stats) : [];
  const hasUnavailableStats = statValues.some((value) => value === null);
  const hasAvailableStats = statValues.some((value) => value !== null);
  const showHeaderRefresh = !errorView && degradation.mode !== 'stale' && !hasUnavailableStats;

  function openGovernanceAction(action: TenantGovernanceAction) {
    setGovernanceAction(action);
    setGovernanceReason('');
    setGovernanceOutcome(null);
    mutation.reset();
  }

  function closeGovernanceAction(open: boolean) {
    if (open) return;
    setGovernanceAction(null);
    setGovernanceReason('');
    setGovernanceOutcome(null);
    mutation.reset();
  }

  function confirmGovernanceAction() {
    if (!detail || !governanceAction || !governanceReasonValid) return;
    setGovernanceOutcome(null);
    mutation.mutate(
      { status: nextStatus, reason: governanceReason.trim() },
      {
        onSuccess: (result) =>
          setGovernanceOutcome({
            status: 'success',
            title: result.tenant.status === 'suspended' ? 'Tenant suspended' : 'Tenant reinstated',
            description:
              'The tenant lifecycle status was updated. Tenant catalog, order, payment, and customer records were not modified.',
            auditReference: result.audit.id,
            correlationId: result.audit.correlationId,
            requestId: result.audit.id,
          }),
        onError: (error) => setGovernanceOutcome(governanceFailureOutcome(error)),
      },
    );
  }

  function openFlagAction(action: TenantGovernanceFlagAction) {
    setFlagAction(action);
    setFlagCode(
      action.mode === 'remove' ? action.flag : (availableFlagOptions[0] ?? 'manual_review'),
    );
    setFlagReason('');
    setFlagOutcome(null);
    flagMutation.reset();
  }

  function closeFlagAction(open: boolean) {
    if (open) return;
    setFlagAction(null);
    setFlagReason('');
    setFlagOutcome(null);
    flagMutation.reset();
  }

  function confirmFlagAction() {
    if (!flagAction || !selectedFlagCode || !flagReasonValid) return;
    setFlagOutcome(null);
    flagMutation.mutate(
      {
        action: flagAction.mode,
        flag: selectedFlagCode,
        reason: flagReason.trim(),
      },
      {
        onSuccess: (result) =>
          setFlagOutcome({
            status: 'success',
            title:
              result.audit.action === 'add_tenant_flag'
                ? 'Governance flag added'
                : 'Governance flag removed',
            description:
              'The tenant governance flag state was updated. Tenant catalog, order, payment, and customer records were not modified.',
            auditReference: result.audit.id,
            correlationId: result.audit.correlationId,
            requestId: result.audit.id,
          }),
        onError: (error) => setFlagOutcome(governanceFlagFailureOutcome(error)),
      },
    );
  }

  return (
    <AdminPage>
      <AdminBreadcrumbs items={getAdminBreadcrumbsForRoute('tenant-detail')} />
      <AdminPageHeader
        eyebrow="Platform administration"
        title={detail?.tenant.name ?? 'Tenant detail'}
        description="Governance posture and aggregate operational context. Customer records, credentials, and tenant business operations remain excluded."
        metadata={
          <>
            <Badge variant="secondary">Platform governance</Badge>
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
                className="mt-4 min-h-11 sm:min-h-7"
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
              description="Current platform-governed posture and explicit lifecycle controls."
            >
              <AdminCard
                icon={<ShieldCheck aria-hidden="true" />}
                title="Governance posture"
                description="Lifecycle status is platform metadata; catalog, order, payment, and customer records are not modified."
              >
                <div className="space-y-4">
                  {detail.governance.flags.length ? (
                    <div className="space-y-3">
                      {detail.governance.flags.map((flag) => (
                        <div
                          className="flex items-start justify-between gap-3 rounded-lg border bg-muted/30 p-2.5"
                          key={flag.code}
                        >
                          <div className="min-w-0 space-y-2">
                            <Badge variant="secondary">{formatTenantStatusLabel(flag.code)}</Badge>
                            {flag.note ? (
                              <p className="text-xs leading-5 break-words text-muted-foreground">
                                {flag.note}
                              </p>
                            ) : null}
                            <p className="text-xs text-muted-foreground">
                              Added <TimestampValue value={flag.createdAt} />
                            </p>
                          </div>
                          {canGovernTenants ? (
                            <Button
                              aria-label={`Remove ${formatTenantStatusLabel(flag.code)} flag`}
                              className="min-h-11 min-w-11 sm:min-h-7 sm:min-w-7 shrink-0"
                              onClick={() => openFlagAction({ mode: 'remove', flag: flag.code })}
                              size="icon"
                              type="button"
                              variant="ghost"
                            >
                              <X aria-hidden="true" />
                            </Button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      No additional governance flags are currently recorded for this tenant.
                    </p>
                  )}
                  {canGovernTenants ? (
                    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                      {availableFlagOptions.length ? (
                        <Button
                          className="min-h-11 sm:min-h-7 w-full sm:w-auto"
                          onClick={() => openFlagAction({ mode: 'add' })}
                          type="button"
                          variant="outline"
                        >
                          <Flag aria-hidden="true" /> Add governance flag
                        </Button>
                      ) : null}
                      {detail.tenant.status === 'active' ? (
                        <Button
                          className="min-h-11 sm:min-h-7 w-full sm:w-auto"
                          onClick={() => openGovernanceAction('suspend')}
                          type="button"
                          variant="destructive"
                        >
                          <ShieldAlert aria-hidden="true" /> Suspend tenant
                        </Button>
                      ) : (
                        <Button
                          className="min-h-11 sm:min-h-7 w-full sm:w-auto"
                          onClick={() => openGovernanceAction('reinstate')}
                          type="button"
                        >
                          <CircleCheck aria-hidden="true" /> Reinstate tenant
                        </Button>
                      )}
                    </div>
                  ) : null}
                </div>
              </AdminCard>
            </AdminSection>
          </div>

          <AdminSection
            title="Governance history"
            description="Recent lifecycle and flag changes recorded for this tenant. Entries deep-link to immutable audit detail."
          >
            <AdminCard
              icon={<Activity aria-hidden="true" />}
              title="Recent governance events"
              description="History is append-only; current flag state remains separate from completed events."
            >
              {detail.governance.recentEvents.length ? (
                <ol className="space-y-3">
                  {detail.governance.recentEvents.map((event) => (
                    <li className="rounded-lg border bg-muted/30 p-2.5" key={event.id}>
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-xs font-medium">
                              {formatTenantStatusLabel(event.action)}
                            </p>
                            {event.flag ? (
                              <Badge variant="secondary">
                                {formatTenantStatusLabel(event.flag)}
                              </Badge>
                            ) : null}
                          </div>
                          <p className="text-xs leading-6 break-words text-muted-foreground">
                            {event.reason}
                          </p>
                          <p className="text-xs break-all text-muted-foreground">
                            <TimestampValue value={event.occurredAt} /> · Correlation{' '}
                            <code className="font-mono">{event.correlationId}</code>
                          </p>
                        </div>
                        <Button asChild className="min-h-11 sm:min-h-7 shrink-0" variant="outline">
                          <Link to={`/audit/${encodeURIComponent(event.id)}`}>
                            View audit event
                          </Link>
                        </Button>
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-xs text-muted-foreground">
                  No governance events are currently recorded for this tenant.
                </p>
              )}
            </AdminCard>
          </AdminSection>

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
                        className="min-h-11 sm:min-h-7 w-full px-4 whitespace-normal sm:w-auto"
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
              <Button asChild className="min-h-11 sm:min-h-7 w-full sm:w-auto" variant="outline">
                <Link to={`/audit?tenant_id=${encodeURIComponent(detail.tenant.id)}`}>
                  <Search aria-hidden="true" /> Open filtered audit explorer
                </Link>
              </Button>
            </AdminCard>
          </AdminSection>
        </>
      ) : null}

      {detail ? (
        <GovernanceActionDialog
          actionLabel={governanceAction === 'suspend' ? 'Suspend tenant' : 'Reinstate tenant'}
          confirmDisabled={!governanceReasonValid}
          description={
            governanceAction === 'suspend'
              ? 'Set this tenant lifecycle status to suspended after the required reason is recorded. Tenant catalog, order, payment, and customer records are not modified.'
              : 'Set this tenant lifecycle status to active after the required reason is recorded. Tenant catalog, order, payment, and customer records are not modified.'
          }
          destructive={governanceAction === 'suspend'}
          isSubmitting={mutation.isPending}
          onConfirm={confirmGovernanceAction}
          onOpenChange={closeGovernanceAction}
          open={governanceAction !== null}
          outcome={governanceOutcome}
          pendingLabel={governanceAction === 'suspend' ? 'Suspending…' : 'Reinstating…'}
          requiredPermission="act:tenants"
          scopeItems={[
            { label: 'Tenant ID', value: detail.tenant.id, mono: true },
            {
              label: 'Current status',
              value: formatTenantStatusLabel(detail.tenant.status),
            },
            {
              label: 'Resulting status',
              value: formatTenantStatusLabel(nextStatus),
            },
            {
              label: 'Data effect',
              value: 'Tenant business records are unchanged',
            },
          ]}
          title={governanceAction === 'suspend' ? 'Suspend tenant' : 'Reinstate tenant'}
          typedConfirmation={
            governanceAction === 'suspend'
              ? {
                  expectedText: detail.tenant.id,
                  label: 'Confirm tenant identifier',
                  description:
                    'Type the exact tenant identifier to confirm this tenant is the intended target.',
                }
              : undefined
          }
        >
          {governanceOutcome?.status !== 'success' ? (
            <div className="grid gap-2">
              <label className="text-xs font-medium" htmlFor="tenant-governance-reason">
                Governance reason
              </label>
              <Textarea
                aria-describedby="tenant-governance-reason-help"
                className="min-h-24"
                disabled={mutation.isPending}
                id="tenant-governance-reason"
                onChange={(event) => setGovernanceReason(event.target.value)}
                placeholder="Record the operational or policy reason for this lifecycle change"
                value={governanceReason}
              />
              <p className="text-xs text-muted-foreground" id="tenant-governance-reason-help">
                At least 8 characters. This reason is stored with the append-only governance audit
                event.
              </p>
            </div>
          ) : null}
        </GovernanceActionDialog>
      ) : null}

      {detail && flagAction ? (
        <GovernanceActionDialog
          actionLabel={flagAction.mode === 'add' ? 'Add flag' : 'Remove flag'}
          confirmDisabled={!flagReasonValid || (flagAction.mode === 'add' && !selectedFlagCode)}
          description={
            flagAction.mode === 'add'
              ? 'Apply one bounded governance flag after the required reason is recorded. Tenant catalog, order, payment, and customer records are not modified.'
              : 'Remove this active governance flag after the required reason is recorded. Tenant catalog, order, payment, and customer records are not modified.'
          }
          destructive={flagAction.mode === 'remove'}
          isSubmitting={flagMutation.isPending}
          onConfirm={confirmFlagAction}
          onOpenChange={closeFlagAction}
          open
          outcome={flagOutcome}
          pendingLabel={flagAction.mode === 'add' ? 'Adding flag…' : 'Removing flag…'}
          requiredPermission="act:tenants"
          scopeItems={[
            { label: 'Tenant ID', value: detail.tenant.id, mono: true },
            {
              label: 'Governance flag',
              value: selectedFlagCode ? formatTenantStatusLabel(selectedFlagCode) : 'Not selected',
            },
            {
              label: 'Result',
              value:
                flagAction.mode === 'add'
                  ? 'Flag becomes active and auditable'
                  : 'Flag becomes inactive and remains in audit history',
            },
            {
              label: 'Data effect',
              value: 'Tenant business records are unchanged',
            },
          ]}
          title={flagAction.mode === 'add' ? 'Add governance flag' : 'Remove governance flag'}
        >
          {flagOutcome?.status !== 'success' ? (
            <div className="space-y-4">
              {flagAction.mode === 'add' ? (
                <div className="grid gap-2">
                  <label className="text-xs font-medium" htmlFor="tenant-governance-flag">
                    Governance flag
                  </label>
                  <Select
                    disabled={flagMutation.isPending}
                    onValueChange={(value) => setFlagCode(value as AdminTenantGovernanceFlagCode)}
                    value={selectedFlagCode}
                  >
                    <SelectTrigger
                      className="min-h-11 sm:min-h-7 w-full"
                      id="tenant-governance-flag"
                    >
                      <SelectValue placeholder="Select governance flag" />
                    </SelectTrigger>
                    <SelectContent>
                      {availableFlagOptions.map((code) => (
                        <SelectItem key={code} value={code}>
                          {formatTenantStatusLabel(code)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
              <div className="grid gap-2">
                <label className="text-xs font-medium" htmlFor="tenant-governance-flag-reason">
                  Governance reason
                </label>
                <Textarea
                  aria-describedby="tenant-governance-flag-reason-help"
                  className="min-h-24"
                  disabled={flagMutation.isPending}
                  id="tenant-governance-flag-reason"
                  onChange={(event) => setFlagReason(event.target.value)}
                  placeholder="Record the operational or policy reason for this flag change"
                  value={flagReason}
                />
                <p
                  className="text-xs text-muted-foreground"
                  id="tenant-governance-flag-reason-help"
                >
                  At least 8 characters. This reason is stored with the append-only governance audit
                  event.
                </p>
              </div>
            </div>
          ) : null}
        </GovernanceActionDialog>
      ) : null}
    </AdminPage>
  );
}
