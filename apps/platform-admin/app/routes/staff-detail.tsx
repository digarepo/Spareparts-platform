/**
 * Defines the platform staff detail and role-governance route.
 *
 * @remarks
 * - **Scope:** platform-admin staff access posture and role assignments.
 * - **Authority:** validated staff-detail and role-mutation API responses.
 * - **Invariants:** role changes require explicit confirmation and a recorded reason, credentials and session material are never rendered, and unavailable data is never fabricated.
 */

import { useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldOff,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router';

import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';
import { Field, FieldDescription, FieldLabel } from '@spareparts/ui/components/ui/field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@spareparts/ui/components/ui/select';
import { Input } from '@spareparts/ui/components/ui/input';
import { Skeleton } from '@spareparts/ui/components/ui/skeleton';
import { Textarea } from '@spareparts/ui/components/ui/textarea';

import type { Route } from './+types/staff-detail';

import { AdminFilterBar } from '../components/filter-bar';
import {
  GovernanceActionDialog,
  type GovernanceActionOutcome,
} from '../components/governance/governance-action-dialog';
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
import { AdminDataDegradedBanner } from '../components/states/admin-data-degraded-banner';
import { ApiError } from '../lib/api';
import { formatAuditTimestamp, toAuditIsoTimestamp } from '../lib/audit';
import { statusVariant } from '../lib/status';
import { can, usePlatformAuth } from '../lib/auth';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { describeAdminError } from '../lib/errors/error-view';
import { formatPhone } from '../lib/format';
import { getAdminBreadcrumbsForRoute, getAdminRouteMeta } from '../lib/navigation';
import { createAdminPrefetchLoader } from '../lib/query/prefetch';
import {
  adminStaffAccessEventsPageSizeOptions,
  adminStaffDetailQueryOptions,
  defaultAdminStaffAccessEventsPageSize,
  parseAdminStaffAccessEventsSearchParams,
  useAdminStaffAccessEventsQuery,
  useAdminStaffDetailQuery,
  useAdminStaffRoleMutation,
  useAdminStaffMfaResetMutation,
  useAdminStaffPasswordResetMutation,
  useAdminStaffSessionsRevokeMutation,
  useAdminStaffStatusMutation,
} from '../lib/staff';

/**
 * Provides conservative document metadata for the `staff-detail` route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('staff-detail');
}

/** Warms up the current staff detail query without hiding guarded failures behind a loader error. */
export const clientLoader = createAdminPrefetchLoader((args) => {
  const staffId = args.params.staffId;
  return staffId ? { warmup: [adminStaffDetailQueryOptions(staffId)] } : { warmup: [] };
});

type StaffRoleAction = { mode: 'add' } | { mode: 'remove'; roleCode: string; roleName: string };
type StaffStatusAction = 'suspend' | 'reactivate';

function statusFailureOutcome(error: unknown): GovernanceActionOutcome {
  if (error instanceof ApiError) {
    const description =
      error.status === 403
        ? 'Your platform account does not have the required staff action permission.'
        : error.status === 404
          ? 'The staff account could not be found. Refresh the detail before retrying.'
          : error.status === 409
            ? 'The staff account status changed before this action completed. Refresh the detail and review the current state.'
            : 'The staff account status could not be updated. No access state was changed.';
    return {
      status: 'error',
      title: 'Status update failed',
      description,
      correlationId: error.correlationId,
    };
  }
  return {
    status: 'error',
    title: 'Status update failed',
    description: 'The request could not be completed. No access state was changed.',
  };
}

function revokeFailureOutcome(error: unknown): GovernanceActionOutcome {
  if (error instanceof ApiError) {
    const description =
      error.status === 403
        ? 'Your platform account does not have the required staff action permission.'
        : error.status === 404
          ? 'The staff account could not be found. Refresh the detail before retrying.'
          : 'The staff sessions could not be revoked. No access state was changed.';
    return {
      status: 'error',
      title: 'Session revocation failed',
      description,
      correlationId: error.correlationId,
    };
  }
  return {
    status: 'error',
    title: 'Session revocation failed',
    description: 'The request could not be completed. No access state was changed.',
  };
}

function roleFailureOutcome(error: unknown): GovernanceActionOutcome {
  if (error instanceof ApiError) {
    const description =
      error.status === 403
        ? 'Your platform account does not have the required staff action permission.'
        : error.status === 404
          ? 'The staff account or role could not be found. Refresh the detail before retrying.'
          : error.status === 409
            ? 'The role assignments changed before this action completed. Refresh the detail and review the current state.'
            : 'The staff role could not be updated. No access state was changed.';
    return {
      status: 'error',
      title: 'Role update failed',
      description,
      correlationId: error.correlationId,
    };
  }
  return {
    status: 'error',
    title: 'Role update failed',
    description: 'The request could not be completed. No access state was changed.',
  };
}

function formatLabel(value: string) {
  const normalized = value.trim().replace(/[-_]+/g, ' ');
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
 * Renders the platform staff detail and role-governance page.
 *
 * @returns Staff posture, role assignments with audit-tracked transitions, and bounded access history.
 */
export default function StaffDetailRoute() {
  const { staffId = '' } = useParams();
  const { state: authState } = usePlatformAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const eventsState = parseAdminStaffAccessEventsSearchParams(searchParams);
  const eventsQuery = useAdminStaffAccessEventsQuery(staffId, eventsState);
  const query = useAdminStaffDetailQuery(staffId);
  const mutation = useAdminStaffRoleMutation(staffId);
  const statusMutation = useAdminStaffStatusMutation(staffId);
  const revokeMutation = useAdminStaffSessionsRevokeMutation(staffId);
  const [roleAction, setRoleAction] = useState<StaffRoleAction | null>(null);
  const [selectedRoleCode, setSelectedRoleCode] = useState('');
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);
  const [statusAction, setStatusAction] = useState<StaffStatusAction | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [statusOutcome, setStatusOutcome] = useState<GovernanceActionOutcome | null>(null);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revokeReason, setRevokeReason] = useState('');
  const [revokeOutcome, setRevokeOutcome] = useState<GovernanceActionOutcome | null>(null);
  const resetPasswordMutation = useAdminStaffPasswordResetMutation(staffId);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetReason, setResetReason] = useState('');
  const [resetStepUp, setResetStepUp] = useState('');
  const [resetStepUpMfa, setResetStepUpMfa] = useState('');
  const [resetOutcome, setResetOutcome] = useState<GovernanceActionOutcome | null>(null);
  const [resetPasswordResult, setResetPasswordResult] = useState<{
    temporaryPassword: string;
    revokedSessionCount: number;
  } | null>(null);
  const mfaResetMutation = useAdminStaffMfaResetMutation(staffId);
  const [mfaResetOpen, setMfaResetOpen] = useState(false);
  const [mfaResetReason, setMfaResetReason] = useState('');
  const [mfaResetStepUp, setMfaResetStepUp] = useState('');
  const [mfaResetStepUpMfa, setMfaResetStepUpMfa] = useState('');
  const [mfaResetOutcome, setMfaResetOutcome] = useState<GovernanceActionOutcome | null>(null);
  const detail = query.data;
  const canActOnStaff =
    authState.status === 'authenticated' && can(authState.user.permissions, 'act', 'staff');
  const canAssistStaff =
    authState.status === 'authenticated' &&
    (can(authState.user.permissions, 'act', 'staff') ||
      can(authState.user.permissions, 'act', 'support-tools'));
  const isOwnAccount =
    authState.status === 'authenticated' && authState.user.accountId === detail?.staff.id;
  const nextStatus = statusAction === 'suspend' ? 'suspended' : 'active';
  const statusReasonValid = statusReason.trim().length >= 8;
  const revokeReasonValid = revokeReason.trim().length >= 8;
  const resetReasonValid =
    resetReason.trim().length >= 8 && resetStepUp.length > 0 && /^\d{6}$/.test(resetStepUpMfa);
  const mfaResetReasonValid =
    mfaResetReason.trim().length >= 8 &&
    mfaResetStepUp.length > 0 &&
    /^\d{6}$/.test(mfaResetStepUpMfa);
  const reasonValid = reason.trim().length >= 8;
  const degradation = evaluateAdminDataDegradation(
    query.isError ? query.error : undefined,
    Boolean(detail),
  );
  const errorView = query.isError && !detail ? describeAdminError(query.error) : undefined;
  const showHeaderRefresh = !errorView && degradation.mode !== 'stale';
  const selectedRole =
    roleAction?.mode === 'add'
      ? detail?.availableRoles.find((role) => role.code === selectedRoleCode)
      : undefined;
  const targetRoleCode = roleAction?.mode === 'remove' ? roleAction.roleCode : selectedRoleCode;
  const targetRoleName =
    roleAction?.mode === 'remove' ? roleAction.roleName : (selectedRole?.name ?? 'Not selected');

  function openRoleAction(action: StaffRoleAction) {
    setRoleAction(action);
    setSelectedRoleCode('');
    setReason('');
    setOutcome(null);
    mutation.reset();
  }

  function closeRoleAction(open: boolean) {
    if (open) return;
    setRoleAction(null);
    setSelectedRoleCode('');
    setReason('');
    setOutcome(null);
    mutation.reset();
  }

  function confirmRoleAction() {
    if (!detail || !roleAction || !reasonValid || !targetRoleCode) return;
    setOutcome(null);
    mutation.mutate(
      { action: roleAction.mode, roleCode: targetRoleCode, reason: reason.trim() },
      {
        onSuccess: (result) =>
          setOutcome({
            status: 'success',
            title: roleAction.mode === 'add' ? 'Role assigned' : 'Role removed',
            description: 'The role assignment was recorded with an append-only audit event.',
            auditReference: result.audit.id,
            correlationId: result.audit.correlationId,
          }),
        onError: (error) => setOutcome(roleFailureOutcome(error)),
      },
    );
  }

  function openStatusAction(action: StaffStatusAction) {
    setStatusAction(action);
    setStatusReason('');
    setStatusOutcome(null);
    statusMutation.reset();
  }

  function closeStatusAction(open: boolean) {
    if (open) return;
    setStatusAction(null);
    setStatusReason('');
    setStatusOutcome(null);
    statusMutation.reset();
  }

  function confirmStatusAction() {
    if (!detail || !statusAction || !statusReasonValid) return;
    setStatusOutcome(null);
    statusMutation.mutate(
      { status: nextStatus, reason: statusReason.trim() },
      {
        onSuccess: (result) =>
          setStatusOutcome({
            status: 'success',
            title: result.staff.status === 'suspended' ? 'Staff suspended' : 'Staff reactivated',
            description:
              'The staff account lifecycle status was updated and recorded with an append-only audit event.',
            auditReference: result.audit.id,
            correlationId: result.audit.correlationId,
          }),
        onError: (error) => setStatusOutcome(statusFailureOutcome(error)),
      },
    );
  }

  function openRevokeAction() {
    setRevokeOpen(true);
    setRevokeReason('');
    setRevokeOutcome(null);
    revokeMutation.reset();
  }

  function closeRevokeAction(open: boolean) {
    if (open) return;
    setRevokeOpen(false);
    setRevokeReason('');
    setRevokeOutcome(null);
    revokeMutation.reset();
  }

  function openResetAction() {
    setResetOpen(true);
    setResetReason('');
    setResetStepUp('');
    setResetStepUpMfa('');
    setResetOutcome(null);
    setResetPasswordResult(null);
    resetPasswordMutation.reset();
  }

  function closeResetAction(open: boolean) {
    if (open) return;
    setResetOpen(false);
    setResetReason('');
    setResetStepUp('');
    setResetStepUpMfa('');
    setResetOutcome(null);
    setResetPasswordResult(null);
    resetPasswordMutation.reset();
  }

  function confirmResetAction() {
    if (!detail || !resetReasonValid) return;
    setResetOutcome(null);
    resetPasswordMutation.mutate(
      { reason: resetReason.trim(), stepUpPassword: resetStepUp, stepUpMfaCode: resetStepUpMfa },
      {
        onSuccess: (result) => {
          setResetPasswordResult({
            temporaryPassword: result.temporaryPassword,
            revokedSessionCount: result.revokedSessionCount,
          });
          setResetOutcome({
            status: 'success',
            title: 'Password reset',
            description:
              'A temporary password was issued. The staff member must set a new password at next sign-in.',
            auditReference: result.audit.id,
            correlationId: result.audit.correlationId,
          });
        },
        onError: (error) =>
          setResetOutcome({
            status: 'error',
            title: 'Password reset failed',
            description: 'The password could not be reset. Credential state was not changed.',
          }),
      },
    );
  }

  function openMfaResetAction() {
    setMfaResetOpen(true);
    setMfaResetReason('');
    setMfaResetStepUp('');
    setMfaResetStepUpMfa('');
    setMfaResetOutcome(null);
    mfaResetMutation.reset();
  }

  function closeMfaResetAction(open: boolean) {
    if (open) return;
    setMfaResetOpen(false);
    setMfaResetReason('');
    setMfaResetStepUp('');
    setMfaResetStepUpMfa('');
    setMfaResetOutcome(null);
    mfaResetMutation.reset();
  }

  function confirmMfaResetAction() {
    if (!detail || !mfaResetReasonValid) return;
    setMfaResetOutcome(null);
    mfaResetMutation.mutate(
      {
        confirmEmail: detail.staff.email,
        reason: mfaResetReason.trim(),
        stepUpPassword: mfaResetStepUp,
        stepUpMfaCode: mfaResetStepUpMfa,
      },
      {
        onSuccess: (result) =>
          setMfaResetOutcome({
            status: 'success',
            title: 'MFA reset',
            description: result.mfaWasEnabled
              ? 'Multi-factor authentication is disabled and all sessions were revoked. The member re-enrolls after signing in with their password.'
              : 'No active MFA enrollment was found. All sessions were still revoked.',
            auditReference: result.audit.id,
            correlationId: result.audit.correlationId,
          }),
        onError: () =>
          setMfaResetOutcome({
            status: 'error',
            title: 'MFA reset failed',
            description: 'The enrollment could not be reset. MFA state was not changed.',
          }),
      },
    );
  }

  function confirmRevokeAction() {
    if (!detail || !revokeReasonValid) return;
    setRevokeOutcome(null);
    revokeMutation.mutate(
      { reason: revokeReason.trim() },
      {
        onSuccess: (result) =>
          setRevokeOutcome({
            status: 'success',
            title: 'Sessions revoked',
            description: `${result.revokedSessionCount} active platform session${
              result.revokedSessionCount === 1 ? '' : 's'
            } revoked and recorded with an append-only audit event.`,
            auditReference: result.audit.id,
            correlationId: result.audit.correlationId,
          }),
        onError: (error) => setRevokeOutcome(revokeFailureOutcome(error)),
      },
    );
  }

  function updateEventsPage(pageIndex: number) {
    const next = new URLSearchParams(searchParams);
    if (pageIndex > 0) next.set('ev_page', String(pageIndex + 1));
    else next.delete('ev_page');
    setSearchParams(next);
  }

  function updateEventsPageSize(pageSize: number) {
    const next = new URLSearchParams(searchParams);
    if (pageSize !== defaultAdminStaffAccessEventsPageSize) {
      next.set('ev_page_size', String(pageSize));
    } else {
      next.delete('ev_page_size');
    }
    next.delete('ev_page');
    setSearchParams(next);
  }

  const events = eventsQuery.data?.events ?? [];
  const eventsPagination = eventsQuery.data?.pagination;
  const eventsFrom =
    eventsPagination && eventsPagination.total > 0
      ? (eventsPagination.page - 1) * eventsPagination.pageSize + 1
      : 0;
  const eventsTo = eventsPagination
    ? Math.min(eventsPagination.page * eventsPagination.pageSize, eventsPagination.total)
    : 0;

  return (
    <AdminPage>
      <AdminBreadcrumbs items={getAdminBreadcrumbsForRoute('staff-detail')} />
      <AdminPageHeader
        eyebrow="Platform administration"
        title={detail?.staff.displayName ?? detail?.staff.email ?? 'Staff detail'}
        description="Manage roles, account status, and sign-in activity."
        metadata={
          <>
            <Badge variant="secondary">Platform governance</Badge>
            {detail ? (
              <Badge variant={statusVariant(detail.staff.status)}>
                {formatLabel(detail.staff.status)}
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
        <div className="space-y-6" role="status" aria-label="Loading staff detail">
          <span className="sr-only">Loading staff detail</span>
          <div className="grid gap-4 xl:grid-cols-2">
            <Skeleton className="h-56" />
            <Skeleton className="h-56" />
          </div>
          <Skeleton className="h-36" />
        </div>
      ) : null}

      {errorView ? (
        <AdminSection
          title="Staff detail unavailable"
          description="We couldn’t load this staff member’s details. Try again."
        >
          <AdminCard
            title={errorView.title}
            description={errorView.description}
            icon={<ShieldCheck aria-hidden="true" />}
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
          <AdminSection title="Account posture" description="Account details and recent sign-in.">
            <AdminCard icon={<KeyRound aria-hidden="true" />} title="Staff account">
              <dl className="grid gap-4 sm:grid-cols-2">
                <DetailItem label="Email" value={detail.staff.email} />
                <DetailItem
                  label="Name"
                  value={
                    detail.staff.displayName ?? (
                      <span className="text-muted-foreground">Not set</span>
                    )
                  }
                />
                {detail.profile ? (
                  <>
                    <DetailItem
                      label="Phone"
                      value={formatPhone(detail.profile.phone) ?? 'Not set'}
                    />
                    <DetailItem label="Job title" value={detail.profile.jobTitle ?? 'Not set'} />
                  </>
                ) : null}
                <DetailItem
                  label="Account ID"
                  value={<CopyableId value={detail.staff.id} label="account ID" />}
                />
                <DetailItem
                  label="Status"
                  value={
                    <Badge variant={statusVariant(detail.staff.status)}>
                      {formatLabel(detail.staff.status)}
                    </Badge>
                  }
                />
                <DetailItem
                  label="Created"
                  value={
                    <time dateTime={toAuditIsoTimestamp(detail.staff.createdAt)}>
                      {formatAuditTimestamp(detail.staff.createdAt)}
                    </time>
                  }
                />
                <DetailItem
                  label="Last successful platform login"
                  value={<ActivityTimestamp value={detail.staff.lastLoginAt} />}
                />
              </dl>
              {canAssistStaff ? (
                <div className="mt-4 flex flex-col gap-2 border-t pt-4 sm:flex-row sm:flex-wrap">
                  {canActOnStaff ? (
                    detail.staff.status === 'active' ? (
                      isOwnAccount ? (
                        <p className="text-xs text-muted-foreground">
                          Your own staff account cannot be suspended from this surface.
                        </p>
                      ) : (
                        <AdminButton
                          className="w-full sm:w-auto"
                          onClick={() => openStatusAction('suspend')}
                          type="button"
                          variant="destructive"
                        >
                          <ShieldAlert aria-hidden="true" /> Suspend staff account
                        </AdminButton>
                      )
                    ) : (
                      <AdminButton
                        className="w-full sm:w-auto"
                        onClick={() => openStatusAction('reactivate')}
                        type="button"
                      >
                        <CircleCheck aria-hidden="true" /> Reactivate staff account
                      </AdminButton>
                    )
                  ) : null}
                  <AdminButton
                    className="w-full sm:w-auto"
                    onClick={openRevokeAction}
                    type="button"
                    variant="outline"
                  >
                    <KeyRound aria-hidden="true" /> Revoke sessions
                  </AdminButton>
                  <AdminButton
                    className="w-full sm:w-auto"
                    onClick={openResetAction}
                    type="button"
                    variant="outline"
                  >
                    <KeyRound aria-hidden="true" /> Reset password
                  </AdminButton>
                  <AdminButton
                    className="w-full sm:w-auto"
                    onClick={openMfaResetAction}
                    type="button"
                    variant="outline"
                  >
                    <ShieldOff aria-hidden="true" /> Reset MFA
                  </AdminButton>
                </div>
              ) : null}
            </AdminCard>
          </AdminSection>

          <AdminSection
            actions={
              canActOnStaff && detail.availableRoles.length > 0 ? (
                <AdminButton
                  className="w-full sm:w-auto"
                  onClick={() => openRoleAction({ mode: 'add' })}
                  type="button"
                  variant="outline"
                >
                  <Plus aria-hidden="true" />
                  Assign role
                </AdminButton>
              ) : undefined
            }
            description="Roles determine what this staff member can access. Changes are recorded in the audit log."
            title="Role assignments"
          >
            {detail.roles.length === 0 ? (
              <AdminCard icon={<ShieldCheck aria-hidden="true" />} title="No roles assigned">
                <p className="text-xs text-muted-foreground">
                  This staff account currently has no platform role assignments.
                </p>
              </AdminCard>
            ) : (
              <ul className="grid gap-3">
                {detail.roles.map((assignment) => (
                  <li className="rounded-xl border bg-card p-3" key={assignment.role.code}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{assignment.role.name}</p>
                        <p className="mt-1 text-xs break-all text-muted-foreground">
                          <code className="font-mono">{assignment.role.code}</code>
                        </p>
                      </div>
                      {canActOnStaff ? (
                        <AdminButton
                          onClick={() =>
                            openRoleAction({
                              mode: 'remove',
                              roleCode: assignment.role.code,
                              roleName: assignment.role.name,
                            })
                          }
                          type="button"
                          variant="outline"
                        >
                          <X aria-hidden="true" />
                          Remove role
                        </AdminButton>
                      ) : null}
                    </div>
                    <dl className="mt-3 grid gap-3 sm:grid-cols-3">
                      <DetailItem
                        label="Assigned"
                        value={
                          <time dateTime={toAuditIsoTimestamp(assignment.assignedAt)}>
                            {formatAuditTimestamp(assignment.assignedAt)}
                          </time>
                        }
                      />
                      <DetailItem
                        label="Assigned by"
                        value={
                          <CopyableId
                            value={assignment.assignedBy}
                            label="assigned-by account ID"
                          />
                        }
                      />
                      <DetailItem
                        label="Recorded reason"
                        value={
                          assignment.reason ?? (
                            <span className="text-muted-foreground">Not recorded</span>
                          )
                        }
                      />
                    </dl>
                  </li>
                ))}
              </ul>
            )}
          </AdminSection>

          <AdminSection description="Recent sign-in activity, newest first." title="Access events">
            <AdminCard icon={<KeyRound aria-hidden="true" />} title="Account access events">
              <div className="space-y-3">
                <AdminFilterBar
                  filters={[
                    {
                      type: 'select',
                      key: 'ev_type',
                      label: 'Event type',
                      allLabel: 'All event types',
                      options: (eventsQuery.data?.filters.eventTypes ?? []).map((eventType) => ({
                        value: eventType,
                        label: formatLabel(eventType),
                      })),
                    },
                    {
                      type: 'select',
                      key: 'ev_outcome',
                      label: 'Outcome',
                      allLabel: 'All outcomes',
                      options: [
                        { value: 'success', label: 'Success' },
                        { value: 'failure', label: 'Failed' },
                      ],
                    },
                  ]}
                  search={false}
                />
                {eventsQuery.isPending ? (
                  <p className="text-xs text-muted-foreground">Loading access events…</p>
                ) : eventsQuery.isError ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      Access events could not be loaded. No event data was fabricated.
                    </p>
                    <AdminButton
                      onClick={() => void eventsQuery.refetch()}
                      type="button"
                      variant="outline"
                    >
                      Retry
                    </AdminButton>
                  </div>
                ) : events.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No access events match the current filters for this staff account.
                  </p>
                ) : (
                  <ul className="grid gap-2">
                    {events.map((event) => (
                      <li
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
                        key={event.id}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <Badge variant={statusVariant(event.success ? 'success' : 'failed')}>
                            {event.success ? 'Success' : 'Failed'}
                          </Badge>
                          <Link
                            className="text-xs font-medium break-all underline-offset-2 hover:underline"
                            to={`/audit/${encodeURIComponent(event.id)}`}
                          >
                            {formatLabel(event.eventType)}
                          </Link>
                        </div>
                        <time
                          className="text-xs text-muted-foreground"
                          dateTime={toAuditIsoTimestamp(event.occurredAt)}
                        >
                          {formatAuditTimestamp(event.occurredAt)}
                        </time>
                        {event.failureReason ? (
                          <p className="w-full text-xs break-words text-muted-foreground">
                            {event.failureReason}
                          </p>
                        ) : null}
                        {event.ipAddress || event.userAgent ? (
                          <p className="w-full text-xs break-words text-muted-foreground">
                            {[event.ipAddress, event.userAgent].filter(Boolean).join(' · ')}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
                {eventsPagination ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                    <p className="text-xs text-muted-foreground">
                      Showing {eventsFrom} to {eventsTo} of {eventsPagination.total}
                    </p>
                    <div className="flex items-center gap-2">
                      <Select
                        onValueChange={(value) => updateEventsPageSize(Number(value))}
                        value={String(eventsState.pageSize)}
                      >
                        <SelectTrigger
                          aria-label="Access events page size"
                          className="min-h-11 w-auto sm:min-h-7"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {adminStaffAccessEventsPageSizeOptions.map((size) => (
                            <SelectItem key={size} value={String(size)}>
                              {size} per page
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <AdminButton
                        aria-label="Previous access events page"
                        disabled={eventsState.pageIndex === 0 || eventsQuery.isFetching}
                        onClick={() => updateEventsPage(eventsState.pageIndex - 1)}
                        type="button"
                        variant="outline"
                      >
                        <ChevronLeft aria-hidden="true" />
                        Previous
                      </AdminButton>
                      <span className="text-xs text-muted-foreground">
                        Page {eventsPagination.page} of {Math.max(eventsPagination.totalPages, 1)}
                      </span>
                      <AdminButton
                        aria-label="Next access events page"
                        disabled={
                          eventsState.pageIndex + 1 >= eventsPagination.totalPages ||
                          eventsQuery.isFetching
                        }
                        onClick={() => updateEventsPage(eventsState.pageIndex + 1)}
                        type="button"
                        variant="outline"
                      >
                        Next
                        <ChevronRight aria-hidden="true" />
                      </AdminButton>
                    </div>
                  </div>
                ) : null}
              </div>
            </AdminCard>
          </AdminSection>
        </>
      ) : null}

      {detail && roleAction ? (
        <GovernanceActionDialog
          actionLabel={roleAction.mode === 'add' ? 'Assign role' : 'Remove role'}
          confirmDisabled={!reasonValid || (roleAction.mode === 'add' && !selectedRoleCode)}
          description={
            roleAction.mode === 'add'
              ? 'Grant one platform role to this staff account after the required reason is recorded. Credentials and sessions are not modified.'
              : 'Remove this platform role from the staff account after the required reason is recorded. Credentials and sessions are not modified.'
          }
          destructive={roleAction.mode === 'remove'}
          isSubmitting={mutation.isPending}
          onConfirm={confirmRoleAction}
          onOpenChange={closeRoleAction}
          open
          outcome={outcome}
          pendingLabel={roleAction.mode === 'add' ? 'Assigning role…' : 'Removing role…'}
          requiredPermission="act:staff"
          scopeItems={[
            { label: 'Staff account', value: detail.staff.email, mono: false },
            { label: 'Account ID', value: detail.staff.id, mono: true },
            { label: 'Role', value: targetRoleName },
            {
              label: 'Result',
              value:
                roleAction.mode === 'add'
                  ? 'Role becomes active immediately'
                  : 'Role access ends immediately; history remains in audit',
            },
            { label: 'Data effect', value: 'Credentials and sessions are unchanged' },
          ]}
          title={roleAction.mode === 'add' ? 'Assign platform role' : 'Remove platform role'}
        >
          {outcome?.status !== 'success' ? (
            <div className="space-y-4">
              {roleAction.mode === 'add' ? (
                <Field className="grid gap-2">
                  <FieldLabel className="text-xs font-medium" htmlFor="staff-role-code">
                    Platform role
                  </FieldLabel>
                  <Select
                    disabled={mutation.isPending}
                    onValueChange={setSelectedRoleCode}
                    value={selectedRoleCode}
                  >
                    <SelectTrigger className="min-h-11 w-full sm:min-h-7" id="staff-role-code">
                      <SelectValue placeholder="Select platform role" />
                    </SelectTrigger>
                    <SelectContent>
                      {detail.availableRoles.map((role) => (
                        <SelectItem key={role.code} value={role.code}>
                          {role.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              ) : null}
              <Field className="grid gap-2">
                <FieldLabel className="text-xs font-medium" htmlFor="staff-role-reason">
                  Governance reason
                </FieldLabel>
                <Textarea
                  aria-describedby="staff-role-reason-help"
                  className="min-h-24"
                  disabled={mutation.isPending}
                  id="staff-role-reason"
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Enter a reason"
                  value={reason}
                />
                <FieldDescription id="staff-role-reason-help">
                  At least 8 characters. Saved in the audit log.
                </FieldDescription>
              </Field>
            </div>
          ) : null}
        </GovernanceActionDialog>
      ) : null}

      {detail && statusAction ? (
        <GovernanceActionDialog
          actionLabel={statusAction === 'suspend' ? 'Suspend account' : 'Reactivate account'}
          confirmDisabled={!statusReasonValid}
          description={
            statusAction === 'suspend'
              ? 'Set this staff account lifecycle status to suspended after the required reason is recorded. Role assignments, credentials, and audit history are not modified.'
              : 'Set this staff account lifecycle status back to active after the required reason is recorded. Role assignments, credentials, and audit history are not modified.'
          }
          destructive={statusAction === 'suspend'}
          isSubmitting={statusMutation.isPending}
          onConfirm={confirmStatusAction}
          onOpenChange={closeStatusAction}
          open
          outcome={statusOutcome}
          pendingLabel={statusAction === 'suspend' ? 'Suspending…' : 'Reactivating…'}
          requiredPermission="act:staff"
          scopeItems={[
            { label: 'Staff account', value: detail.staff.email, mono: false },
            { label: 'Account ID', value: detail.staff.id, mono: true },
            {
              label: 'Result',
              value:
                statusAction === 'suspend'
                  ? 'Platform sign-in and governed actions are blocked'
                  : 'Platform sign-in and governed actions resume',
            },
            { label: 'Data effect', value: 'Roles, credentials, and history are unchanged' },
          ]}
          title={statusAction === 'suspend' ? 'Suspend staff account' : 'Reactivate staff account'}
        >
          {statusOutcome?.status !== 'success' ? (
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="staff-status-reason">
                Governance reason
              </FieldLabel>
              <Textarea
                aria-describedby="staff-status-reason-help"
                className="min-h-24"
                disabled={statusMutation.isPending}
                id="staff-status-reason"
                onChange={(event) => setStatusReason(event.target.value)}
                placeholder="Enter a reason"
                value={statusReason}
              />
              <FieldDescription id="staff-status-reason-help">
                At least 8 characters. Saved in the audit log.
              </FieldDescription>
            </Field>
          ) : null}
        </GovernanceActionDialog>
      ) : null}

      {detail && revokeOpen ? (
        <GovernanceActionDialog
          actionLabel="Revoke sessions"
          confirmDisabled={!revokeReasonValid}
          description="Sign this staff member out on all devices. They’ll need to sign in again. Enter their email and a reason to confirm."
          destructive
          isSubmitting={revokeMutation.isPending}
          onConfirm={confirmRevokeAction}
          onOpenChange={closeRevokeAction}
          open
          outcome={revokeOutcome}
          pendingLabel="Revoking sessions…"
          requiredPermission="act:staff or act:support-tools"
          scopeItems={[
            { label: 'Staff account', value: detail.staff.email, mono: false },
            { label: 'Account ID', value: detail.staff.id, mono: true },
            {
              label: 'Result',
              value: 'All active platform sessions end immediately',
            },
            {
              label: 'Data effect',
              value: 'Account status, roles, credentials, and history are unchanged',
            },
          ]}
          title="Revoke staff sessions"
          typedConfirmation={{
            expectedText: detail.staff.email,
            label: 'Type the staff email to confirm',
            description:
              'Session revocation signs this account out of every active platform session.',
          }}
        >
          {revokeOutcome?.status !== 'success' ? (
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="staff-revoke-reason">
                Governance reason
              </FieldLabel>
              <Textarea
                aria-describedby="staff-revoke-reason-help"
                className="min-h-24"
                disabled={revokeMutation.isPending}
                id="staff-revoke-reason"
                onChange={(event) => setRevokeReason(event.target.value)}
                placeholder="Enter a reason"
                value={revokeReason}
              />
              <FieldDescription id="staff-revoke-reason-help">
                At least 8 characters. Saved in the audit log.
              </FieldDescription>
            </Field>
          ) : null}
        </GovernanceActionDialog>
      ) : null}

      {detail && resetOpen ? (
        <GovernanceActionDialog
          actionLabel="Reset password"
          confirmDisabled={!resetReasonValid}
          description="Issue a temporary password and sign this staff member out everywhere. They must set a new password at next sign-in. Enter their email, your own current password, and a reason to confirm."
          destructive
          isSubmitting={resetPasswordMutation.isPending}
          onConfirm={confirmResetAction}
          onOpenChange={closeResetAction}
          open
          outcome={resetOutcome}
          pendingLabel="Resetting password…"
          requiredPermission="act:staff or act:support-tools"
          scopeItems={[
            { label: 'Staff account', value: detail.staff.email, mono: false },
            { label: 'Account ID', value: detail.staff.id, mono: true },
            {
              label: 'Result',
              value: 'Temporary password issued once; all sessions end immediately',
            },
            {
              label: 'Data effect',
              value: 'The previous password and its sessions become unusable',
            },
          ]}
          title="Reset staff password"
          typedConfirmation={{
            expectedText: detail.staff.email,
            label: 'Type the staff email to confirm',
            description:
              'Password reset replaces the credential and ends every active platform session.',
          }}
        >
          {resetPasswordResult ? (
            <div className="grid gap-2 rounded-md border p-3">
              <p className="text-xs font-medium">Temporary password (shown once)</p>
              <code className="break-all rounded bg-muted px-2 py-1 font-mono text-sm">
                {resetPasswordResult.temporaryPassword}
              </code>
              <FieldDescription>
                Share this with the staff member through a private channel. It is not stored and
                cannot be shown again. {resetPasswordResult.revokedSessionCount} session
                {resetPasswordResult.revokedSessionCount === 1 ? '' : 's'} revoked.
              </FieldDescription>
            </div>
          ) : resetOutcome?.status !== 'success' ? (
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="staff-reset-reason">
                Governance reason
              </FieldLabel>
              <Textarea
                aria-describedby="staff-reset-reason-help"
                className="min-h-24"
                disabled={resetPasswordMutation.isPending}
                id="staff-reset-reason"
                onChange={(event) => setResetReason(event.target.value)}
                placeholder="Enter a reason"
                value={resetReason}
              />
              <FieldDescription id="staff-reset-reason-help">
                At least 8 characters. Saved in the audit log.
              </FieldDescription>
            </Field>
          ) : null}
          {resetOutcome?.status !== 'success' && !resetPasswordResult ? (
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="staff-reset-step-up">
                Your current password
              </FieldLabel>
              <Input
                aria-describedby="staff-reset-step-up-help"
                autoComplete="current-password"
                disabled={resetPasswordMutation.isPending}
                id="staff-reset-step-up"
                type="password"
                value={resetStepUp}
                onChange={(event) => setResetStepUp(event.target.value)}
              />
              <FieldDescription id="staff-reset-step-up-help">
                Step-up authentication is required for credential recovery actions. It is verified
                and never stored.
              </FieldDescription>
            </Field>
          ) : null}
          {resetOutcome?.status !== 'success' && !resetPasswordResult ? (
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="staff-reset-step-up-mfa">
                Your authenticator code
              </FieldLabel>
              <Input
                aria-describedby="staff-reset-step-up-mfa-help"
                autoComplete="one-time-code"
                disabled={resetPasswordMutation.isPending}
                id="staff-reset-step-up-mfa"
                inputMode="numeric"
                maxLength={6}
                placeholder="6-digit code"
                value={resetStepUpMfa}
                onChange={(event) => setResetStepUpMfa(event.target.value.replace(/\D/g, ''))}
              />
              <FieldDescription id="staff-reset-step-up-mfa-help">
                A fresh code from your authenticator is required. It is verified and never stored.
              </FieldDescription>
            </Field>
          ) : null}
        </GovernanceActionDialog>
      ) : null}

      {detail && mfaResetOpen ? (
        <GovernanceActionDialog
          actionLabel="Reset MFA"
          confirmDisabled={!mfaResetReasonValid}
          description="Disable this staff member's multi-factor authentication and sign them out everywhere. They re-enroll after signing in with their password. Enter their email, your own current password, and a reason to confirm."
          destructive
          isSubmitting={mfaResetMutation.isPending}
          onConfirm={confirmMfaResetAction}
          onOpenChange={closeMfaResetAction}
          open
          outcome={mfaResetOutcome}
          pendingLabel="Resetting MFA…"
          requiredPermission="act:staff or act:support-tools"
          scopeItems={[
            { label: 'Staff account', value: detail.staff.email, mono: false },
            { label: 'Account ID', value: detail.staff.id, mono: true },
            {
              label: 'Result',
              value: 'MFA disabled, recovery codes destroyed, all sessions end',
            },
            {
              label: 'Data effect',
              value: 'The member must enroll an authenticator again after sign-in',
            },
          ]}
          title="Reset staff MFA"
          typedConfirmation={{
            expectedText: detail.staff.email,
            label: 'Type the staff email to confirm',
            description:
              'MFA reset removes the second sign-in factor and ends every active platform session.',
          }}
        >
          {mfaResetOutcome?.status !== 'success' ? (
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="staff-mfa-reset-reason">
                Governance reason
              </FieldLabel>
              <Textarea
                aria-describedby="staff-mfa-reset-reason-help"
                className="min-h-24"
                disabled={mfaResetMutation.isPending}
                id="staff-mfa-reset-reason"
                onChange={(event) => setMfaResetReason(event.target.value)}
                placeholder="Enter a reason"
                value={mfaResetReason}
              />
              <FieldDescription id="staff-mfa-reset-reason-help">
                At least 8 characters. Saved in the audit log.
              </FieldDescription>
            </Field>
          ) : null}
          {mfaResetOutcome?.status !== 'success' ? (
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="staff-mfa-reset-step-up">
                Your current password
              </FieldLabel>
              <Input
                aria-describedby="staff-mfa-reset-step-up-help"
                autoComplete="current-password"
                disabled={mfaResetMutation.isPending}
                id="staff-mfa-reset-step-up"
                type="password"
                value={mfaResetStepUp}
                onChange={(event) => setMfaResetStepUp(event.target.value)}
              />
              <FieldDescription id="staff-mfa-reset-step-up-help">
                Step-up authentication is required for credential recovery actions. It is verified
                and never stored.
              </FieldDescription>
            </Field>
          ) : null}
          {mfaResetOutcome?.status !== 'success' ? (
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="staff-mfa-reset-step-up-mfa">
                Your authenticator code
              </FieldLabel>
              <Input
                aria-describedby="staff-mfa-reset-step-up-mfa-help"
                autoComplete="one-time-code"
                disabled={mfaResetMutation.isPending}
                id="staff-mfa-reset-step-up-mfa"
                inputMode="numeric"
                maxLength={6}
                placeholder="6-digit code"
                value={mfaResetStepUpMfa}
                onChange={(event) => setMfaResetStepUpMfa(event.target.value.replace(/\D/g, ''))}
              />
              <FieldDescription id="staff-mfa-reset-step-up-mfa-help">
                A fresh code from your authenticator is required. It is verified and never stored.
              </FieldDescription>
            </Field>
          ) : null}
        </GovernanceActionDialog>
      ) : null}
    </AdminPage>
  );
}
