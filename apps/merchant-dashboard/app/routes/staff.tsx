/**
 * Defines the read-only store staff directory route.
 *
 * @remarks
 * - **Scope:** merchant-dashboard staff list.
 * - **Authority:** shareable URL state, validated read-only staff-list queries, and the guarded route inventory.
 * - **Invariants:** the route is read-only, staff credentials and secrets are never rendered, and unavailable backend data is never fabricated.
 */

import { useState } from 'react';
import type { PaginationState } from '@tanstack/react-table';
import { RefreshCw, UserPlus } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router';

import { Checkbox } from '@spareparts/ui/components/ui/checkbox';
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import { Textarea } from '@spareparts/ui/components/ui/textarea';

import type { Route } from './+types/staff';

import { MerchantFilterBar } from '../components/filter-bar';
import {
  GovernanceActionDialog,
  type GovernanceActionOutcome,
} from '../components/governance/governance-action-dialog';
import {
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
  MerchantButton,
} from '../components/page';
import { MerchantStaffListTable } from '../components/staff';
import { StaffMobileCardList } from '../components/staff/staff-mobile-card-list';
import { MobilePagination } from '../components/lists/mobile-pagination';
import { formatResultRange, usePagedResultsFocus } from '../lib/pagination/paged-results';
import { ApiError } from '../lib/api';
import { can, useMerchantAuth } from '../lib/auth';
import { getMerchantRouteMeta } from '../lib/navigation';
import { createMerchantPrefetchLoader } from '../lib/query/prefetch';
import {
  merchantStaffInviteRequestSchema,
  merchantStaffStatuses,
  defaultAdminStaffPageSize,
  merchantStaffQueryOptions,
  parseAdminStaffListSearchParams,
  useMerchantStaffInviteMutation,
  useMerchantStaffQuery,
} from '../lib/staff';

/**
 * Provides conservative document metadata for the `staff` route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('staff');
}

/**
 * Prefetches the read-only staff-list query represented by the incoming shareable URL.
 *
 * @remarks
 * The query is warmup-only so authentication loss, backend unavailability, or contract failure
 * remains visible inside the guarded route instead of hiding the entire page behind a loader
 * error. No privileged response data is returned by the loader.
 */
export const clientLoader = createMerchantPrefetchLoader((args) => {
  const searchParams = new URL(args.request.url).searchParams;
  return {
    warmup: [merchantStaffQueryOptions(parseAdminStaffListSearchParams(searchParams))],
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
          ? `${error.message} No account was created.`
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
/**
 * Renders the read-only store staff directory.
 *
 * @returns The URL-filtered, server-paginated staff list inside the shared admin shell.
 */
export default function StaffRoute() {
  const navigate = useNavigate();
  const { state: authState } = useMerchantAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const listState = parseAdminStaffListSearchParams(searchParams);
  const { containerProps: staffPagedProps } = usePagedResultsFocus(listState.pageIndex);
  const staffQuery = useMerchantStaffQuery(listState);
  const inviteMutation = useMerchantStaffInviteMutation();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRoleCodes, setInviteRoleCodes] = useState<string[]>([]);
  const [inviteReason, setInviteReason] = useState('');
  const [inviteOutcome, setInviteOutcome] = useState<GovernanceActionOutcome | null>(null);
  const [invitationLink, setInvitationLink] = useState<string | null>(null);
  const hasActiveFilters = Boolean(listState.query || listState.role || listState.status);
  const roleOptions = [...(staffQuery.data?.filters.roles ?? [])];
  const canInvite =
    authState.status === 'authenticated' && can(authState.user.permissions, 'act', 'staff');
  const inviteEmailValid = merchantStaffInviteRequestSchema.shape.email.safeParse(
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
    setInvitationLink(null);
    inviteMutation.reset();
  }

  function closeInvite(open: boolean) {
    if (open) return;
    setInviteOpen(false);
    setInviteEmail('');
    setInviteRoleCodes([]);
    setInviteReason('');
    setInviteOutcome(null);
    setInvitationLink(null);
    inviteMutation.reset();
  }

  function confirmInvite() {
    if (!inviteValid) return;
    setInviteOutcome(null);
    setInvitationLink(null);
    inviteMutation.mutate(
      { email: inviteEmail.trim(), roleCodes: inviteRoleCodes, reason: inviteReason.trim() },
      {
        onSuccess: (result) => {
          const link = `${window.location.origin}/invite/accept?token=${encodeURIComponent(result.inviteToken)}`;
          setInvitationLink(link);
          setInviteOutcome({
            status: 'success',
            title: 'Staff invited',
            description: result.inviteEmailQueued
              ? `An invitation email was sent to the staff member. The link below is a one-time fallback if the email does not arrive; it expires ${result.inviteExpiresAt} and is shown only once here.`
              : `The store staff account was created but the invitation email could not be queued. Share the link with the staff member through a secure channel; it expires ${result.inviteExpiresAt} and is shown only once here.`,
            auditReference: result.audit.id,
            correlationId: result.audit.correlationId,
          });
        },
        onError: (error) => setInviteOutcome(inviteFailureOutcome(error)),
      },
    );
  }

  return (
    <MerchantPage>
      <MerchantPageHeader
        title="Store staff"
        description="Your team's access and account status."
        metadata={
          <>
            <MerchantLastRefreshed refreshedAt={staffQuery.dataUpdatedAt || undefined} />
          </>
        }
        actions={
          <>
            {canInvite ? (
              <MerchantButton onClick={openInvite} type="button">
                <UserPlus aria-hidden="true" />
                Invite staff
              </MerchantButton>
            ) : null}
            <MerchantButton
              className="hidden sm:inline-flex"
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
            </MerchantButton>
          </>
        }
      />

      <MerchantSection>
        <div className="space-y-3">
          <MerchantFilterBar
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
                options: merchantStaffStatuses.map((status) => ({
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
          <div className="outline-none sm:hidden" {...staffPagedProps}>
            <StaffMobileCardList
              data={staffQuery.data}
              hasActiveFilters={hasActiveFilters}
              isError={staffQuery.isError}
              isPending={staffQuery.isPending}
              onRetry={() => void staffQuery.refetch()}
            />
            {staffQuery.data ? (
              <MobilePagination
                label="Staff pages"
                pageIndex={listState.pageIndex}
                totalPages={staffQuery.data.pagination.totalPages}
                range={formatResultRange(
                  staffQuery.data.staff.length > 0
                    ? listState.pageIndex * listState.pageSize + 1
                    : 0,
                  listState.pageIndex * listState.pageSize + staffQuery.data.staff.length,
                  staffQuery.data.pagination.total,
                )}
                onPageChange={(pageIndex) =>
                  updatePagination({ pageIndex, pageSize: listState.pageSize })
                }
              />
            ) : null}
          </div>
          <div className="hidden sm:block">
            <MerchantStaffListTable
              data={staffQuery.data}
              dataUpdatedAt={staffQuery.dataUpdatedAt}
              error={staffQuery.error}
              hasActiveFilters={hasActiveFilters}
              isError={staffQuery.isError}
              isPending={staffQuery.isPending}
              onOpenStaff={(member) => navigate(`/staff/${encodeURIComponent(member.id)}`)}
              onPaginationChange={updatePagination}
              onRetry={() => void staffQuery.refetch()}
              pageIndex={listState.pageIndex}
              pageSize={listState.pageSize}
            />
          </div>
        </div>
      </MerchantSection>

      {inviteOpen ? (
        <GovernanceActionDialog
          actionLabel="Invite staff"
          confirmDisabled={!inviteValid}
          description="Choose roles for the new staff member. You’ll receive an invitation link once. Share it with them securely."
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
              value: 'Staff account becomes active with a 7-day invitation link',
            },
            {
              label: 'Data effect',
              value:
                'A new identity, account, invitation token, and role assignments are created; no credential exists until the link is accepted',
            },
          ]}
          layout="columns"
          title="Invite store staff"
        >
          {inviteOutcome?.status === 'success' && invitationLink ? (
            <Field className="grid gap-2">
              <FieldLabel className="text-xs font-medium" htmlFor="staff-invite-accept-link">
                Invitation link
              </FieldLabel>
              <Input
                className="font-mono text-xs"
                id="staff-invite-accept-link"
                readOnly
                value={invitationLink}
              />
              <p className="text-xs text-muted-foreground">
                Copy this link now and share it with the staff member through a secure channel. The
                link expires in 7 days and cannot be retrieved again after this dialog closes.
              </p>
            </Field>
          ) : (
            <div className="space-y-4">
              <Field className="grid gap-2">
                <FieldLabel className="text-xs font-medium" htmlFor="staff-invite-email">
                  Staff email
                </FieldLabel>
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
              </Field>
              <FieldSet className="grid gap-2">
                <FieldLegend variant="label" className="text-xs font-medium">
                  Store roles
                </FieldLegend>
                {roleOptions.length > 0 ? (
                  <div className="grid gap-1 rounded-lg border bg-muted/40 p-3">
                    {roleOptions.map((role) => (
                      <FieldLabel
                        className="flex min-h-11 sm:min-h-8 cursor-pointer flex-wrap items-center gap-2 text-xs"
                        key={role.code}
                      >
                        <Checkbox
                          checked={inviteRoleCodes.includes(role.code)}
                          disabled={inviteMutation.isPending}
                          onCheckedChange={() => toggleInviteRole(role.code)}
                        />
                        <span>{role.name}</span>
                        <code className="text-muted-foreground">{role.code}</code>
                      </FieldLabel>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Store roles are still loading or unavailable. At least one role is required.
                  </p>
                )}
              </FieldSet>
              <Field className="grid gap-2">
                <FieldLabel className="text-xs font-medium" htmlFor="staff-invite-reason">
                  Reason
                </FieldLabel>
                <Textarea
                  aria-describedby="staff-invite-reason-help"
                  className="min-h-24"
                  disabled={inviteMutation.isPending}
                  id="staff-invite-reason"
                  onChange={(event) => setInviteReason(event.target.value)}
                  placeholder="Enter a reason"
                  value={inviteReason}
                />
                <FieldDescription id="staff-invite-reason-help">
                  At least 8 characters. Saved in the audit log.
                </FieldDescription>
              </Field>
            </div>
          )}
        </GovernanceActionDialog>
      ) : null}
    </MerchantPage>
  );
}
