/**
 * Defines the read-only platform staff directory route.
 *
 * @remarks
 * - **Scope:** platform-admin staff list.
 * - **Authority:** shareable URL state, validated read-only staff-list queries, and the guarded route inventory.
 * - **Invariants:** the route is read-only, staff credentials and secrets are never rendered, and unavailable backend data is never fabricated.
 */

import { useState } from 'react';
import type { PaginationState } from '@tanstack/react-table';
import { RefreshCw, UserPlus } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router';

import { Badge, Button, Input, Textarea } from '@spareparts/ui';

import type { Route } from './+types/staff';

import { AdminFilterBar } from '../components/filter-bar';
import {
  GovernanceActionDialog,
  type GovernanceActionOutcome,
} from '../components/governance/governance-action-dialog';
import { AdminLastRefreshed, AdminPage, AdminPageHeader, AdminSection } from '../components/page';
import { AdminStaffListTable } from '../components/staff';
import { ApiError } from '../lib/api';
import { can, usePlatformAuth } from '../lib/auth';
import { getAdminRouteMeta } from '../lib/navigation';
import { createAdminPrefetchLoader } from '../lib/query/prefetch';
import {
  adminStaffInviteRequestSchema,
  adminStaffStatuses,
  defaultAdminStaffPageSize,
  adminStaffQueryOptions,
  parseAdminStaffListSearchParams,
  useAdminStaffInviteMutation,
  useAdminStaffQuery,
} from '../lib/staff';

/**
 * Provides conservative document metadata for the `staff` route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('staff');
}

/**
 * Prefetches the read-only staff-list query represented by the incoming shareable URL.
 *
 * @remarks
 * The query is warmup-only so authentication loss, backend unavailability, or contract failure
 * remains visible inside the guarded route instead of hiding the entire page behind a loader
 * error. No privileged response data is returned by the loader.
 */
export const clientLoader = createAdminPrefetchLoader((args) => {
  const searchParams = new URL(args.request.url).searchParams;
  return {
    warmup: [adminStaffQueryOptions(parseAdminStaffListSearchParams(searchParams))],
  };
});

const staffStatusLabels: Record<string, string> = {
  active: 'Active',
  suspended: 'Suspended',
  closed: 'Closed',
};

function inviteFailureOutcome(error: unknown): GovernanceActionOutcome {
  if (error instanceof ApiError) {
    const description =
      error.status === 403
        ? 'Your platform account does not have the required staff action permission.'
        : error.status === 409
          ? 'The invitation could not be completed for the provided details. No account was created.'
          : 'The staff invitation could not be completed. No account was created.';
    return {
      status: 'error',
      title: 'Invitation failed',
      description,
      correlationId: error.correlationId,
    };
  }
  return {
    status: 'error',
    title: 'Invitation failed',
    description: 'The request could not be completed. No account was created.',
  };
}

/**
 * Builds the staff detail route path for one account identifier.
 *
 * @param staffId - Staff account identifier from the validated list row.
 * @returns Encoded staff detail path.
 */
function staffDetailPath(staffId: string) {
  return `/staff/${encodeURIComponent(staffId)}`;
}

/**
 * Renders the read-only platform staff directory.
 *
 * @returns The URL-filtered, server-paginated staff list inside the shared admin shell.
 */
export default function StaffRoute() {
  const navigate = useNavigate();
  const { state: authState } = usePlatformAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const listState = parseAdminStaffListSearchParams(searchParams);
  const staffQuery = useAdminStaffQuery(listState);
  const inviteMutation = useAdminStaffInviteMutation();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRoleCodes, setInviteRoleCodes] = useState<string[]>([]);
  const [inviteReason, setInviteReason] = useState('');
  const [inviteOutcome, setInviteOutcome] = useState<GovernanceActionOutcome | null>(null);
  const [temporaryPassword, setTemporaryPassword] = useState<string | null>(null);
  const hasActiveFilters = Boolean(listState.query || listState.role || listState.status);
  const roleOptions = [...(staffQuery.data?.filters.roles ?? [])];
  const canInvite =
    authState.status === 'authenticated' && can(authState.user.permissions, 'act', 'staff');
  const inviteEmailValid = adminStaffInviteRequestSchema.shape.email.safeParse(
    inviteEmail.trim(),
  ).success;
  const inviteReasonValid = inviteReason.trim().length >= 8;
  const inviteValid = inviteEmailValid && inviteRoleCodes.length > 0 && inviteReasonValid;
  if (listState.role && !roleOptions.some((role) => role.code === listState.role)) {
    roleOptions.push({ code: listState.role, name: listState.role });
  }

  const updatePagination = (pagination: PaginationState) => {
    const next = new URLSearchParams(searchParams);
    if (pagination.pageIndex > 0) next.set('page', String(pagination.pageIndex + 1));
    else next.delete('page');

    if (pagination.pageSize !== defaultAdminStaffPageSize) {
      next.set('page_size', String(pagination.pageSize));
    } else {
      next.delete('page_size');
    }
    setSearchParams(next);
  };

  function toggleInviteRole(roleCode: string) {
    setInviteRoleCodes((current) =>
      current.includes(roleCode)
        ? current.filter((code) => code !== roleCode)
        : [...current, roleCode],
    );
  }

  function openInvite() {
    setInviteOpen(true);
    setInviteEmail('');
    setInviteRoleCodes([]);
    setInviteReason('');
    setInviteOutcome(null);
    setTemporaryPassword(null);
    inviteMutation.reset();
  }

  function closeInvite(open: boolean) {
    if (open) return;
    setInviteOpen(false);
    setInviteEmail('');
    setInviteRoleCodes([]);
    setInviteReason('');
    setInviteOutcome(null);
    setTemporaryPassword(null);
    inviteMutation.reset();
  }

  function confirmInvite() {
    if (!inviteValid) return;
    setInviteOutcome(null);
    setTemporaryPassword(null);
    inviteMutation.mutate(
      { email: inviteEmail.trim(), roleCodes: inviteRoleCodes, reason: inviteReason.trim() },
      {
        onSuccess: (result) => {
          setTemporaryPassword(result.temporaryPassword);
          setInviteOutcome({
            status: 'success',
            title: 'Staff invited',
            description:
              'The platform staff account was created with a generated temporary password. Convey it to the staff member out of band; it is shown only once here.',
            auditReference: result.audit.id,
            correlationId: result.audit.correlationId,
          });
        },
        onError: (error) => setInviteOutcome(inviteFailureOutcome(error)),
      },
    );
  }

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Platform administration"
        title="Platform staff"
        description="Read-only platform staff directory for access posture and account visibility. Use search and shareable URL filters to narrow staff records."
        metadata={
          <>
            <Badge variant="secondary">Read-only</Badge>
            <Badge variant="secondary">Platform scope</Badge>
            <AdminLastRefreshed refreshedAt={staffQuery.dataUpdatedAt || undefined} />
          </>
        }
        actions={
          <>
            {canInvite ? (
              <Button onClick={openInvite} type="button">
                <UserPlus aria-hidden="true" />
                Invite staff
              </Button>
            ) : null}
            <Button
              disabled={staffQuery.isFetching}
              onClick={() => void staffQuery.refetch()}
              type="button"
              variant="outline"
            >
              <RefreshCw
                aria-hidden="true"
                className={staffQuery.isFetching ? 'animate-spin' : undefined}
              />
              {staffQuery.isFetching ? 'Refreshing…' : 'Refresh'}
            </Button>
          </>
        }
      />

      <AdminSection
        title="Staff directory"
        description="Platform staff identity, role assignments, account status, and last successful login."
      >
        <div className="space-y-3">
          <AdminFilterBar
            filters={[
              {
                type: 'select',
                key: 'role',
                label: 'Role',
                allLabel: 'All roles',
                options: roleOptions.map((role) => ({
                  value: role.code,
                  label: role.name,
                })),
              },
              {
                type: 'select',
                key: 'status',
                label: 'Status',
                allLabel: 'All statuses',
                options: adminStaffStatuses.map((status) => ({
                  value: status,
                  label: staffStatusLabels[status] ?? status,
                })),
              },
            ]}
            search={{
              key: 'q',
              label: 'Search staff',
              placeholder: 'Search by email or account ID',
            }}
          />
          <AdminStaffListTable
            data={staffQuery.data}
            dataUpdatedAt={staffQuery.dataUpdatedAt}
            error={staffQuery.error}
            hasActiveFilters={hasActiveFilters}
            isError={staffQuery.isError}
            isPending={staffQuery.isPending}
            onOpenStaff={(member) => navigate(staffDetailPath(member.id))}
            onPaginationChange={updatePagination}
            onRetry={() => void staffQuery.refetch()}
            pageIndex={listState.pageIndex}
            pageSize={listState.pageSize}
          />
        </div>
      </AdminSection>

      {inviteOpen ? (
        <GovernanceActionDialog
          actionLabel="Invite staff"
          confirmDisabled={!inviteValid}
          description="Create a new platform staff account with the selected roles and a generated temporary password. The password is shown exactly once in the outcome and must be conveyed to the staff member out of band."
          isSubmitting={inviteMutation.isPending}
          onConfirm={confirmInvite}
          onOpenChange={closeInvite}
          open
          outcome={inviteOutcome}
          pendingLabel="Inviting staff…"
          requiredPermission="act:staff"
          scopeItems={[
            { label: 'Email', value: inviteEmail.trim() || 'Not provided', mono: false },
            {
              label: 'Roles',
              value:
                inviteRoleCodes.length > 0
                  ? roleOptions
                      .filter((role) => inviteRoleCodes.includes(role.code))
                      .map((role) => role.name)
                      .join(', ')
                  : 'None selected',
            },
            {
              label: 'Result',
              value: 'Staff account becomes active immediately with a temporary password',
            },
            {
              label: 'Data effect',
              value: 'A new identity, account, credential, and role assignments are created',
            },
          ]}
          title="Invite platform staff"
        >
          {inviteOutcome?.status === 'success' && temporaryPassword ? (
            <div className="grid gap-2">
              <label className="text-xs font-medium" htmlFor="staff-invite-temp-password">
                Temporary password
              </label>
              <Input
                className="font-mono text-xs"
                id="staff-invite-temp-password"
                readOnly
                value={temporaryPassword}
              />
              <p className="text-xs text-muted-foreground">
                Copy this password now and share it with the staff member through a secure channel.
                It cannot be retrieved again after this dialog closes.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid gap-2">
                <label className="text-xs font-medium" htmlFor="staff-invite-email">
                  Staff email
                </label>
                <Input
                  autoComplete="off"
                  className="min-h-11 sm:min-h-7"
                  disabled={inviteMutation.isPending}
                  id="staff-invite-email"
                  onChange={(event) => setInviteEmail(event.target.value)}
                  placeholder="staff.member@example.com"
                  type="email"
                  value={inviteEmail}
                />
              </div>
              <fieldset className="grid gap-2">
                <legend className="text-xs font-medium">Platform roles</legend>
                {roleOptions.length > 0 ? (
                  <div className="grid gap-1 rounded-lg border bg-muted/40 p-3">
                    {roleOptions.map((role) => (
                      <label
                        className="flex min-h-7 cursor-pointer items-center gap-2 text-xs"
                        key={role.code}
                      >
                        <input
                          checked={inviteRoleCodes.includes(role.code)}
                          className="size-3.5 accent-current"
                          disabled={inviteMutation.isPending}
                          onChange={() => toggleInviteRole(role.code)}
                          type="checkbox"
                        />
                        <span>{role.name}</span>
                        <code className="text-muted-foreground">{role.code}</code>
                      </label>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Platform roles are still loading or unavailable. At least one role is required.
                  </p>
                )}
              </fieldset>
              <div className="grid gap-2">
                <label className="text-xs font-medium" htmlFor="staff-invite-reason">
                  Governance reason
                </label>
                <Textarea
                  aria-describedby="staff-invite-reason-help"
                  className="min-h-24"
                  disabled={inviteMutation.isPending}
                  id="staff-invite-reason"
                  onChange={(event) => setInviteReason(event.target.value)}
                  placeholder="Record the operational or policy reason for this invitation"
                  value={inviteReason}
                />
                <p className="text-xs text-muted-foreground" id="staff-invite-reason-help">
                  At least 8 characters. This reason is stored with the append-only governance audit
                  event.
                </p>
              </div>
            </div>
          )}
        </GovernanceActionDialog>
      ) : null}
    </AdminPage>
  );
}
