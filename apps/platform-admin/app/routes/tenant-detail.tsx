/**
 * Defines the platform tenant detail and governance route.
 *
 * @remarks
 * - **Scope:** platform-admin tenant observability and governance controls.
 * - **Authority:** validated tenant-detail and governance mutation API responses.
 * - **Invariants:** tenant business records are never mutated, no customer PII is exposed, and unavailable data is never fabricated.
 */

import { useEffect, useState } from 'react';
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

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Field, FieldDescription, FieldLabel } from '@spareparts/ui/components/ui/field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@spareparts/ui/components/ui/select';
import { Skeleton } from '@spareparts/ui/components/ui/skeleton';
import { Textarea } from '@spareparts/ui/components/ui/textarea';

import type { Route } from './+types/tenant-detail';

import {
  AdminBreadcrumbs,
  AdminCard,
  AdminLastRefreshed,
  AdminPage,
  AdminPageHeader,
  AdminSection,
  AdminButton,
  CopyableId,
} from '../components/page';
import {
  GovernanceActionDialog,
  type GovernanceActionOutcome,
} from '../components/governance/governance-action-dialog';
import { AdminDataDegradedBanner } from '../components/states/admin-data-degraded-banner';
import { DegradedDataBanner } from '../components/states/degraded-data-banner';
import { ApiError } from '../lib/api';
import { formatAuditTimestamp, toAuditIsoTimestamp } from '../lib/audit';
import { statusVariant } from '../lib/status';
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
  useAdminTenantVerificationMutation,
  fetchAdminTenantComplianceDocuments,
  type AdminTenantComplianceDocument,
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
type TenantGovernanceAction = 'suspend' | 'reinstate' | 'approve' | 'reject';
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
  const verificationMutation = useAdminTenantVerificationMutation(tenantId);
  const [verificationAction, setVerificationAction] = useState<
    'verified' | 'rejected' | 'pending_review' | null
  >(null);
  const [verificationReason, setVerificationReason] = useState('');
  const [verificationOutcome, setVerificationOutcome] = useState<GovernanceActionOutcome | null>(
    null,
  );
  const [documents, setDocuments] = useState<AdminTenantComplianceDocument[]>([]);
  const [documentsError, setDocumentsError] = useState<string | null>(null);
  const [documentViewError, setDocumentViewError] = useState<string | null>(null);

  useEffect(() => {
    if (!tenantId || authState.status !== 'authenticated') return;
    let cancelled = false;
    fetchAdminTenantComplianceDocuments(tenantId)
      .then((result) => {
        if (!cancelled) setDocuments(result.documents);
      })
      .catch(() => {
        if (!cancelled) setDocumentsError('Compliance documents could not be loaded.');
      });
    return () => {
      cancelled = true;
    };
  }, [tenantId, authState.status]);

  async function viewDocument(documentId: string) {
    setDocumentViewError(null);
    const { getStoredAccessToken } = await import('../lib/auth/session-storage');
    const { API_BASE_URL } = await import('../lib/api/config');
    const token = getStoredAccessToken();
    const response = await fetch(
      `${API_BASE_URL}/admin/tenants/${encodeURIComponent(tenantId)}/documents/${encodeURIComponent(documentId)}/content`,
      { headers: token ? { authorization: `Bearer ${token}` } : {} },
    );
    if (!response.ok) {
      setDocumentViewError('The document could not be opened for review.');
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
  }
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
  const nextStatus =
    governanceAction === 'suspend'
      ? 'suspended'
      : governanceAction === 'reject'
        ? 'rejected'
        : 'active';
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
            title:
              result.tenant.status === 'suspended'
                ? 'Tenant suspended'
                : result.tenant.status === 'rejected'
                  ? 'Tenant onboarding rejected'
                  : governanceAction === 'approve'
                    ? 'Tenant onboarding approved'
                    : 'Tenant reinstated',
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

  const verificationReasonValid = verificationReason.trim().length >= 8;

  function openVerificationAction(action: 'verified' | 'rejected' | 'pending_review') {
    setVerificationAction(action);
    setVerificationReason('');
    setVerificationOutcome(null);
    verificationMutation.reset();
  }

  function confirmVerificationAction() {
    if (!verificationAction || !verificationReasonValid) return;
    setVerificationOutcome(null);
    verificationMutation.mutate(
      { status: verificationAction, reason: verificationReason.trim() },
      {
        onSuccess: (result) =>
          setVerificationOutcome({
            status: 'success',
            title: 'Verification decision recorded',
            description:
              'The licensing verification state was updated. The merchant owners receive an email notification of this decision.',
            auditReference: result.audit.id,
            correlationId: result.audit.correlationId,
            requestId: result.audit.id,
          }),
        onError: (error) => setVerificationOutcome(governanceFailureOutcome(error)),
      },
    );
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
              <Badge variant={statusVariant(detail.tenant.status)}>
                {formatTenantStatusLabel(detail.tenant.status)}
              </Badge>
            ) : null}
            <AdminLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />
          </>
        }
        actions={
          showHeaderRefresh ? (
            <AdminButton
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
            </AdminButton>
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
              <p className="text-xs">
                Reference: <CopyableId value={errorView.correlationId} label="correlation ID" />
              </p>
            ) : null}
            {errorView.retryable ? (
              <AdminButton
                className="mt-4"
                onClick={() => void query.refetch()}
                type="button"
                variant="outline"
              >
                Retry
              </AdminButton>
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
                    value={<CopyableId value={detail.tenant.id} label="tenant ID" />}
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
                            <AdminButton
                              aria-label={`Remove ${formatTenantStatusLabel(flag.code)} flag`}
                              className="min-w-11 sm:min-w-7 shrink-0"
                              onClick={() => openFlagAction({ mode: 'remove', flag: flag.code })}
                              size="icon"
                              type="button"
                              variant="ghost"
                            >
                              <X aria-hidden="true" />
                            </AdminButton>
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
                        <AdminButton
                          className="w-full sm:w-auto"
                          onClick={() => openFlagAction({ mode: 'add' })}
                          type="button"
                          variant="outline"
                        >
                          <Flag aria-hidden="true" /> Add governance flag
                        </AdminButton>
                      ) : null}
                      {detail.tenant.status === 'pending' ? (
                        <>
                          <AdminButton
                            className="w-full sm:w-auto"
                            onClick={() => openGovernanceAction('approve')}
                            type="button"
                          >
                            <CircleCheck aria-hidden="true" /> Approve onboarding
                          </AdminButton>
                          <AdminButton
                            className="w-full sm:w-auto"
                            onClick={() => openGovernanceAction('reject')}
                            type="button"
                            variant="destructive"
                          >
                            <ShieldAlert aria-hidden="true" /> Reject onboarding
                          </AdminButton>
                        </>
                      ) : null}
                      {detail.tenant.status === 'active' ? (
                        <AdminButton
                          className="w-full sm:w-auto"
                          onClick={() => openGovernanceAction('suspend')}
                          type="button"
                          variant="destructive"
                        >
                          <ShieldAlert aria-hidden="true" /> Suspend tenant
                        </AdminButton>
                      ) : null}
                      {detail.tenant.status === 'suspended' ? (
                        <AdminButton
                          className="w-full sm:w-auto"
                          onClick={() => openGovernanceAction('reinstate')}
                          type="button"
                        >
                          <CircleCheck aria-hidden="true" /> Reinstate tenant
                        </AdminButton>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </AdminCard>
            </AdminSection>
          </div>

          <AdminSection
            title="Licensing verification"
            description="Merchant-declared Ethiopian compliance data and the platform-governed verification decision. Verification is decided by the platform; merchants cannot self-verify."
          >
            <AdminCard
              icon={<ShieldCheck aria-hidden="true" />}
              title="Compliance profile"
              description="Structured licensing data declared by the merchant. The verification badge customers see reflects this decision."
            >
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant={
                      detail.compliance.verificationStatus === 'verified'
                        ? 'success'
                        : detail.compliance.verificationStatus === 'rejected'
                          ? 'destructive'
                          : detail.compliance.verificationStatus === 'pending_review'
                            ? 'warning'
                            : 'secondary'
                    }
                  >
                    {detail.compliance.verificationStatus === 'pending_review'
                      ? 'Pending review'
                      : detail.compliance.verificationStatus.charAt(0).toUpperCase() +
                        detail.compliance.verificationStatus.slice(1)}
                  </Badge>
                </div>
                <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <DetailItem
                    label="Legal business name"
                    value={detail.compliance.legalName ?? 'Not declared'}
                  />
                  <DetailItem
                    label="Business form"
                    value={detail.compliance.businessForm ?? 'Not declared'}
                  />
                  <DetailItem label="TIN" value={detail.compliance.tinNumber ?? 'Not declared'} />
                  <DetailItem
                    label="Commercial registration"
                    value={detail.compliance.commercialRegistrationNumber ?? 'Not declared'}
                  />
                  <DetailItem
                    label="Business license number"
                    value={detail.compliance.businessLicenseNumber ?? 'Not declared'}
                  />
                  <DetailItem
                    label="License renewed until"
                    value={detail.compliance.licenseRenewedUntil ?? 'Not declared'}
                  />
                </dl>
                <div className="space-y-2">
                  <p className="text-xs font-medium text-muted-foreground">
                    Licensing evidence
                  </p>
                  {documentsError ? (
                    <p className="text-xs text-muted-foreground">{documentsError}</p>
                  ) : documents.length ? (
                    <ul className="space-y-2">
                      {documents.map((document) => (
                        <li
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 p-2.5"
                          key={document.id}
                        >
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium">{document.fileName}</p>
                            <p className="text-xs text-muted-foreground">
                              {formatTenantStatusLabel(document.documentType)},{' '}
                              <TimestampValue value={document.createdAt} />
                            </p>
                          </div>
                          {document.status === 'active' ? (
                            <AdminButton
                              className="px-2"
                              onClick={() => void viewDocument(document.id)}
                              size="sm"
                              type="button"
                              variant="link"
                            >
                              View evidence
                            </AdminButton>
                          ) : document.status === 'pending_upload' ? (
                            <div className="flex max-w-xs flex-col items-end gap-1">
                              <Badge variant="warning">Incomplete upload</Badge>
                              <p className="text-right text-xs text-muted-foreground">
                                Metadata only. The file transfer never completed, so there is no
                                evidence to review and this record is not verification eligible.
                              </p>
                            </div>
                          ) : (
                            <Badge variant="neutral">
                              {formatTenantStatusLabel(document.status)}
                            </Badge>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      No licensing evidence uploaded yet. Verification decisions can reference
                      declared data only.
                    </p>
                  )}
                  {documentViewError ? (
                    <p className="text-xs text-destructive">{documentViewError}</p>
                  ) : null}
                </div>
                {canGovernTenants ? (
                  <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                    {detail.compliance.verificationStatus !== 'verified' ? (
                      <AdminButton
                        className="w-full sm:w-auto"
                        onClick={() => openVerificationAction('verified')}
                        type="button"
                      >
                        <CircleCheck aria-hidden="true" /> Verify licensing
                      </AdminButton>
                    ) : null}
                    {detail.compliance.verificationStatus !== 'rejected' ? (
                      <AdminButton
                        className="w-full sm:w-auto"
                        onClick={() => openVerificationAction('rejected')}
                        type="button"
                        variant="destructive"
                      >
                        <ShieldAlert aria-hidden="true" /> Reject licensing
                      </AdminButton>
                    ) : null}
                    {detail.compliance.verificationStatus !== 'pending_review' ? (
                      <AdminButton
                        className="w-full sm:w-auto"
                        onClick={() => openVerificationAction('pending_review')}
                        type="button"
                        variant="outline"
                      >
                        <Flag aria-hidden="true" /> Mark pending review
                      </AdminButton>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </AdminCard>
          </AdminSection>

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
                            <CopyableId
                              value={event.correlationId}
                              label="correlation ID"
                              className="inline-flex"
                            />
                          </p>
                        </div>
                        <AdminButton asChild className="shrink-0" variant="outline">
                          <Link to={`/audit/${encodeURIComponent(event.id)}`}>
                            View audit event
                          </Link>
                        </AdminButton>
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
                      <AdminButton
                        className="w-full px-4 whitespace-normal sm:w-auto"
                        disabled={query.isFetching}
                        onClick={() => void query.refetch()}
                        type="button"
                        variant="outline"
                      >
                        Retry stats
                      </AdminButton>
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
              <AdminButton asChild className="w-full sm:w-auto" variant="outline">
                <Link to={`/audit?tenant_id=${encodeURIComponent(detail.tenant.id)}`}>
                  <Search aria-hidden="true" /> Open filtered audit explorer
                </Link>
              </AdminButton>
            </AdminCard>
          </AdminSection>
        </>
      ) : null}

      {detail ? (
        <GovernanceActionDialog
          actionLabel={
            governanceAction === 'suspend'
              ? 'Suspend tenant'
              : governanceAction === 'approve'
                ? 'Approve onboarding'
                : governanceAction === 'reject'
                  ? 'Reject onboarding'
                  : 'Reinstate tenant'
          }
          confirmDisabled={!governanceReasonValid}
          description={
            governanceAction === 'suspend'
              ? 'Set this tenant lifecycle status to suspended after the required reason is recorded. Tenant catalog, order, payment, and customer records are not modified.'
              : governanceAction === 'approve'
                ? 'Approve this merchant onboarding application. The tenant becomes active and the owner can operate the store.'
                : governanceAction === 'reject'
                  ? 'Reject this merchant onboarding application. The decision is final for this registration and the tenant cannot operate.'
                  : 'Set this tenant lifecycle status to active after the required reason is recorded. Tenant catalog, order, payment, and customer records are not modified.'
          }
          destructive={governanceAction === 'suspend' || governanceAction === 'reject'}
          isSubmitting={mutation.isPending}
          onConfirm={confirmGovernanceAction}
          onOpenChange={closeGovernanceAction}
          open={governanceAction !== null}
          outcome={governanceOutcome}
          pendingLabel={
            governanceAction === 'suspend'
              ? 'Suspending…'
              : governanceAction === 'approve'
                ? 'Approving…'
                : governanceAction === 'reject'
                  ? 'Rejecting…'
                  : 'Reinstating…'
          }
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
          title={
            governanceAction === 'suspend'
              ? 'Suspend tenant'
              : governanceAction === 'approve'
                ? 'Approve onboarding'
                : governanceAction === 'reject'
                  ? 'Reject onboarding'
                  : 'Reinstate tenant'
          }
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
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="tenant-governance-reason">
                Governance reason
              </FieldLabel>
              <Textarea
                aria-describedby="tenant-governance-reason-help"
                className="min-h-24"
                disabled={mutation.isPending}
                id="tenant-governance-reason"
                onChange={(event) => setGovernanceReason(event.target.value)}
                placeholder="Enter a reason"
                value={governanceReason}
              />
              <FieldDescription id="tenant-governance-reason-help">
                At least 8 characters. Saved in the audit log.
              </FieldDescription>
            </Field>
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
                <Field className="grid gap-2">
                  <FieldLabel className="text-xs font-medium" htmlFor="tenant-governance-flag">
                    Governance flag
                  </FieldLabel>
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
                </Field>
              ) : null}
              <Field className="grid gap-2">
                <FieldLabel className="text-xs font-medium" htmlFor="tenant-governance-flag-reason">
                  Governance reason
                </FieldLabel>
                <Textarea
                  aria-describedby="tenant-governance-flag-reason-help"
                  className="min-h-24"
                  disabled={flagMutation.isPending}
                  id="tenant-governance-flag-reason"
                  onChange={(event) => setFlagReason(event.target.value)}
                  placeholder="Enter a reason"
                  value={flagReason}
                />
                <FieldDescription id="tenant-governance-flag-reason-help">
                  At least 8 characters. Saved in the audit log.
                </FieldDescription>
              </Field>
            </div>
          ) : null}
        </GovernanceActionDialog>
      ) : null}

      {detail && verificationAction ? (
        <GovernanceActionDialog
          actionLabel={
            verificationAction === 'verified'
              ? 'Verify licensing'
              : verificationAction === 'rejected'
                ? 'Reject licensing'
                : 'Mark pending review'
          }
          confirmDisabled={!verificationReasonValid}
          description={
            verificationAction === 'verified'
              ? 'Mark this merchant licensing profile as verified after reviewing the declared TIN, commercial registration, and business license. The verified badge becomes visible to customers.'
              : verificationAction === 'rejected'
                ? 'Reject this merchant licensing profile. The merchant must correct the declared compliance data before it can be verified.'
                : 'Mark this merchant licensing profile as pending platform review.'
          }
          destructive={verificationAction === 'rejected'}
          isSubmitting={verificationMutation.isPending}
          onConfirm={confirmVerificationAction}
          onOpenChange={(open) => {
            if (!open) {
              setVerificationAction(null);
              setVerificationReason('');
              setVerificationOutcome(null);
              verificationMutation.reset();
            }
          }}
          open
          outcome={verificationOutcome}
          pendingLabel="Recording decision…"
          requiredPermission="act:tenants"
          scopeItems={[
            { label: 'Tenant ID', value: detail.tenant.id, mono: true },
            {
              label: 'Current verification',
              value: detail.compliance.verificationStatus,
            },
            { label: 'Decision', value: verificationAction },
            {
              label: 'Customer effect',
              value:
                verificationAction === 'verified'
                  ? 'Verified badge becomes visible on the storefront'
                  : 'No verified badge is shown on the storefront',
            },
          ]}
          title="Record licensing verification decision"
        >
          {verificationOutcome?.status !== 'success' ? (
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="tenant-verification-reason">
                Review reason
              </FieldLabel>
              <Textarea
                aria-describedby="tenant-verification-reason-help"
                className="min-h-24"
                disabled={verificationMutation.isPending}
                id="tenant-verification-reason"
                onChange={(event) => setVerificationReason(event.target.value)}
                placeholder="Enter a reason"
                value={verificationReason}
              />
              <FieldDescription id="tenant-verification-reason-help">
                At least 8 characters. Saved in the audit log.
              </FieldDescription>
            </Field>
          ) : null}
        </GovernanceActionDialog>
      ) : null}
    </AdminPage>
  );
}
