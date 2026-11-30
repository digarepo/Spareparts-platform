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
  ShieldCheck,
  X,
} from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router';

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
} from '../components/page';
import { AdminDataDegradedBanner } from '../components/states/admin-data-degraded-banner';
import { ApiError } from '../lib/api';
import { formatAuditTimestamp, toAuditIsoTimestamp } from '../lib/audit';
import { can, usePlatformAuth } from '../lib/auth';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { describeAdminError } from '../lib/errors/error-view';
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

function statusVariant(status: string): 'secondary' | 'destructive' | 'outline' {
  const normalized = status.trim().toLowerCase();
  if (normalized === 'active') return 'secondary';
  if (normalized === 'suspended' || normalized === 'closed') return 'destructive';
  return 'outline';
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
  const detail = query.data;
  const canActOnStaff =
    authState.status === 'authenticated' && can(authState.user.permissions, 'act', 'staff');
  const isOwnAccount =
    authState.status === 'authenticated' && authState.user.accountId === detail?.staff.id;
  const nextStatus = statusAction === 'suspend' ? 'suspended' : 'active';
  const statusReasonValid = statusReason.trim().length >= 8;
  const revokeReasonValid = revokeReason.trim().length >= 8;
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
        title={detail?.staff.email ?? 'Staff detail'}
        description="Staff access posture, platform role assignments, and bounded access history. Credentials and session material are never exposed."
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
          description="No replacement or guessed staff information is shown."
        >
          <AdminCard
            title={errorView.title}
            description={errorView.description}
            icon={<ShieldCheck aria-hidden="true" />}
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
          <AdminSection
            title="Account posture"
            description="Platform-scope account metadata. Credentials and session material are never exposed."
          >
            <AdminCard icon={<KeyRound aria-hidden="true" />} title="Staff account">
              <dl className="grid gap-4 sm:grid-cols-2">
                <DetailItem
                  label="Account ID"
                  value={<code className="font-mono text-xs break-all">{detail.staff.id}</code>}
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
                  value={
                    detail.staff.lastLoginAt ? (
                      <time dateTime={toAuditIsoTimestamp(detail.staff.lastLoginAt)}>
                        {formatAuditTimestamp(detail.staff.lastLoginAt)}
                      </time>
                    ) : (
                      <span className="text-muted-foreground">Not recorded</span>
                    )
                  }
                />
              </dl>
              {canActOnStaff ? (
                <div className="mt-4 flex flex-col gap-2 border-t pt-4 sm:flex-row sm:flex-wrap">
                  {detail.staff.status === 'active' ? (
                    isOwnAccount ? (
                      <p className="text-xs text-muted-foreground">
                        Your own staff account cannot be suspended from this surface.
                      </p>
                    ) : (
                      <Button
                        className="min-h-11 sm:min-h-7 w-full sm:w-auto"
                        onClick={() => openStatusAction('suspend')}
                        type="button"
                        variant="destructive"
                      >
                        <ShieldAlert aria-hidden="true" /> Suspend staff account
                      </Button>
                    )
                  ) : (
                    <Button
                      className="min-h-11 sm:min-h-7 w-full sm:w-auto"
                      onClick={() => openStatusAction('reactivate')}
                      type="button"
                    >
                      <CircleCheck aria-hidden="true" /> Reactivate staff account
                    </Button>
                  )}
                  <Button
                    className="min-h-11 sm:min-h-7 w-full sm:w-auto"
                    onClick={openRevokeAction}
                    type="button"
                    variant="outline"
                  >
                    <KeyRound aria-hidden="true" /> Revoke sessions
                  </Button>
                </div>
              ) : null}
            </AdminCard>
          </AdminSection>

          <AdminSection
            actions={
              canActOnStaff && detail.availableRoles.length > 0 ? (
                <Button
                  className="min-h-11 w-full sm:min-h-7 sm:w-auto"
                  onClick={() => openRoleAction({ mode: 'add' })}
                  type="button"
                  variant="outline"
                >
                  <Plus aria-hidden="true" />
                  Assign role
                </Button>
              ) : undefined
            }
            description="Platform roles currently granted to this account. Changes require a recorded reason and are audit-tracked."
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
                        <Button
                          className="min-h-11 sm:min-h-7"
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
                        </Button>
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
                          <code className="font-mono text-xs break-all">
                            {assignment.assignedBy}
                          </code>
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

          <AdminSection
            description="Paginated authentication events for this account, newest first. Filter by event type or outcome; entries link to audit detail when available. Session tokens and credentials are never shown."
            title="Access events"
          >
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
                    <Button
                      onClick={() => void eventsQuery.refetch()}
                      type="button"
                      variant="outline"
                    >
                      Retry
                    </Button>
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
                          <Badge variant={event.success ? 'secondary' : 'destructive'}>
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
                      Showing {eventsFrom}–{eventsTo} of {eventsPagination.total}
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
                      <Button
                        aria-label="Previous access events page"
                        disabled={eventsState.pageIndex === 0 || eventsQuery.isFetching}
                        onClick={() => updateEventsPage(eventsState.pageIndex - 1)}
                        type="button"
                        variant="outline"
                      >
                        <ChevronLeft aria-hidden="true" />
                        Previous
                      </Button>
                      <span className="text-xs text-muted-foreground">
                        Page {eventsPagination.page} of {Math.max(eventsPagination.totalPages, 1)}
                      </span>
                      <Button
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
                      </Button>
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
                <div className="grid gap-2">
                  <label className="text-xs font-medium" htmlFor="staff-role-code">
                    Platform role
                  </label>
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
                </div>
              ) : null}
              <div className="grid gap-2">
                <label className="text-xs font-medium" htmlFor="staff-role-reason">
                  Governance reason
                </label>
                <Textarea
                  aria-describedby="staff-role-reason-help"
                  className="min-h-24"
                  disabled={mutation.isPending}
                  id="staff-role-reason"
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Record the operational or policy reason for this role change"
                  value={reason}
                />
                <p className="text-xs text-muted-foreground" id="staff-role-reason-help">
                  At least 8 characters. This reason is stored with the append-only governance audit
                  event.
                </p>
              </div>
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
            <div className="grid gap-2">
              <label className="text-xs font-medium" htmlFor="staff-status-reason">
                Governance reason
              </label>
              <Textarea
                aria-describedby="staff-status-reason-help"
                className="min-h-24"
                disabled={statusMutation.isPending}
                id="staff-status-reason"
                onChange={(event) => setStatusReason(event.target.value)}
                placeholder="Record the operational or policy reason for this status change"
                value={statusReason}
              />
              <p className="text-xs text-muted-foreground" id="staff-status-reason-help">
                At least 8 characters. This reason is stored with the append-only governance audit
                event.
              </p>
            </div>
          ) : null}
        </GovernanceActionDialog>
      ) : null}

      {detail && revokeOpen ? (
        <GovernanceActionDialog
          actionLabel="Revoke sessions"
          confirmDisabled={!revokeReasonValid}
          description="Immediately revoke every active platform session for this staff account after the required reason and exact typed confirmation are recorded. The account must sign in again to regain access."
          destructive
          isSubmitting={revokeMutation.isPending}
          onConfirm={confirmRevokeAction}
          onOpenChange={closeRevokeAction}
          open
          outcome={revokeOutcome}
          pendingLabel="Revoking sessions…"
          requiredPermission="act:staff"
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
            <div className="grid gap-2">
              <label className="text-xs font-medium" htmlFor="staff-revoke-reason">
                Governance reason
              </label>
              <Textarea
                aria-describedby="staff-revoke-reason-help"
                className="min-h-24"
                disabled={revokeMutation.isPending}
                id="staff-revoke-reason"
                onChange={(event) => setRevokeReason(event.target.value)}
                placeholder="Record the operational or policy reason for revoking sessions"
                value={revokeReason}
              />
              <p className="text-xs text-muted-foreground" id="staff-revoke-reason-help">
                At least 8 characters. This reason is stored with the append-only governance audit
                event.
              </p>
            </div>
          ) : null}
        </GovernanceActionDialog>
      ) : null}
    </AdminPage>
  );
}
