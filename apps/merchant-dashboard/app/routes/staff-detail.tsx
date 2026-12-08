/**
 * Defines the tenant staff detail route with role and access governance actions.
 *
 * @remarks
 * - **Scope:** merchant-dashboard staff detail for exactly one tenant account.
 * - **Authority:** validated `/tenant/staff/:staffId` detail and mutation responses.
 * - **Invariants:** every governance action is explicit, reasoned, and ends with
 *   the audit receipt; owner lockout protection outcomes surface verbatim.
 */

import { useState } from 'react';
import {
  ArrowLeft,
  KeyRound,
  ShieldCheck,
  ShieldMinus,
  ShieldPlus,
  UserRound,
  UserX,
  UserCheck,
} from 'lucide-react';
import { Link, useParams } from 'react-router';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Checkbox } from '@spareparts/ui/components/ui/checkbox';
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@spareparts/ui/components/ui/field';
import { Textarea } from '@spareparts/ui/components/ui/textarea';

import type { Route } from './+types/staff-detail';

import {
  GovernanceActionDialog,
  type GovernanceActionOutcome,
} from '../components/governance/governance-action-dialog';
import {
  CopyableId,
  DetailItem,
  MerchantCard,
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
  MerchantButton,
} from '../components/page';
import { MerchantRouteErrorBoundary } from '../components/states/merchant-route-error-boundary';
import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { ApiError } from '../lib/api';
import { can, useMerchantAuth } from '../lib/auth';
import { getMerchantRouteMeta } from '../lib/navigation';
import { statusVariant } from '../lib/status';
import {
  useMerchantStaffActionMutation,
  useMerchantStaffDetailQuery,
  type MerchantStaffListItem,
} from '../lib/staff';

/**
 * Provides document metadata for the staff detail route.
 *
 * @param _ - React Router metadata arguments, currently unused.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return [{ title: 'Staff detail · Spareparts merchant' }];
}

export { MerchantRouteErrorBoundary as ErrorBoundary };

type PendingDetailAction =
  | { kind: 'assign-role' }
  | { kind: 'revoke-role'; roleCode: string; roleName: string }
  | { kind: 'disable' }
  | { kind: 'reactivate' };

function actionFailureOutcome(error: unknown, verb: string): GovernanceActionOutcome {
  if (error instanceof ApiError) {
    const description =
      error.status === 403
        ? error.message.includes('permission')
          ? 'Your account does not have the required staff action permission.'
          : error.message
        : error.status === 409
          ? error.message
          : error.status === 404
            ? 'This staff member no longer exists in the store.'
            : `The ${verb} could not be completed.`;
    return {
      status: 'error',
      title: 'Action failed',
      description,
      correlationId: error.correlationId,
    };
  }
  return {
    status: 'error',
    title: 'Action failed',
    description: 'The request could not be completed.',
  };
}

function formatStatusLabel(status: string) {
  const normalized = status.trim().replace(/[-_]+/g, ' ');
  return normalized ? normalized.replace(/\b\w/g, (letter) => letter.toUpperCase()) : 'Unknown';
}

/**
 * Renders the tenant staff detail surface with role and access governance.
 *
 * @returns The detail page for one staff account.
 */
export default function StaffDetailRoute() {
  const params = useParams();
  const staffId = params.staffId ?? '';
  const { state: authState } = useMerchantAuth();
  const detailQuery = useMerchantStaffDetailQuery(staffId);
  const actionMutation = useMerchantStaffActionMutation();

  const [pendingAction, setPendingAction] = useState<PendingDetailAction | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [assignRoleCode, setAssignRoleCode] = useState('');
  const [actionOutcome, setActionOutcome] = useState<GovernanceActionOutcome | null>(null);

  const canAct =
    authState.status === 'authenticated' && can(authState.user.permissions, 'act', 'staff');

  const detail = detailQuery.data;
  const member = detail?.staff;

  function openAction(action: PendingDetailAction) {
    setPendingAction(action);
    setActionReason('');
    setAssignRoleCode('');
    setActionOutcome(null);
    actionMutation.reset();
  }

  function closeAction(open: boolean) {
    if (open) return;
    setPendingAction(null);
    setActionReason('');
    setAssignRoleCode('');
    setActionOutcome(null);
    actionMutation.reset();
  }

  function confirmAction() {
    if (!pendingAction || !member || actionReason.trim().length < 10) return;
    if (pendingAction.kind === 'assign-role' && !assignRoleCode) return;
    const mutationInput =
      pendingAction.kind === 'assign-role'
        ? {
            kind: 'assign-role' as const,
            staffId: member.id,
            roleCode: assignRoleCode,
            reason: actionReason.trim(),
          }
        : pendingAction.kind === 'revoke-role'
          ? {
              kind: 'revoke-role' as const,
              staffId: member.id,
              roleCode: pendingAction.roleCode,
              reason: actionReason.trim(),
            }
          : pendingAction.kind === 'disable'
            ? { kind: 'disable' as const, staffId: member.id, reason: actionReason.trim() }
            : { kind: 'reactivate' as const, staffId: member.id, reason: actionReason.trim() };
    const verb =
      pendingAction.kind === 'assign-role'
        ? 'role assignment'
        : pendingAction.kind === 'revoke-role'
          ? 'role revocation'
          : pendingAction.kind === 'disable'
            ? 'account disable'
            : 'account reactivation';
    actionMutation.mutate(mutationInput, {
      onSuccess: (result) => {
        setActionOutcome({
          status: 'success',
          title: 'Access updated',
          description: `The ${verb} was recorded for ${member.email}.`,
          auditReference: result.audit.id,
          correlationId: result.audit.correlationId,
        });
        void detailQuery.refetch();
      },
      onError: (error) => setActionOutcome(actionFailureOutcome(error, verb)),
    });
  }

  const unheldRoles = (detail?.availableRoles ?? []).filter(
    (role) => !(member?.roles ?? []).some((held) => held.code === role.code),
  );

  return (
    <MerchantPage>
      <div className="mb-2">
        <MerchantButton asChild type="button" variant="ghost" size="sm">
          <Link to="/staff">
            <ArrowLeft aria-hidden="true" />
            Back to staff
          </Link>
        </MerchantButton>
      </div>
      <MerchantPageHeader
        eyebrow="Store staff"
        title={member?.displayName ?? member?.email ?? 'Staff member'}
        description={
          member?.displayName ? member.email : 'Staff account detail and access governance.'
        }
        metadata={
          <>
            {member ? (
              <Badge variant={statusVariant(member.status)}>
                {formatStatusLabel(member.status)}
              </Badge>
            ) : null}
            <MerchantLastRefreshed refreshedAt={detailQuery.dataUpdatedAt || undefined} />
          </>
        }
      />

      {detailQuery.isError ? (
        <MerchantSection>
          <p className="text-xs text-muted-foreground">
            The staff detail could not be loaded. It may have been removed, or the service is
            unavailable. Return to the staff directory and retry.
          </p>
        </MerchantSection>
      ) : null}

      {member ? (
        <>
          <MerchantSection title="Identity" description="Account identity and activity.">
            <MerchantCard icon={<UserRound aria-hidden="true" />} title="Staff account">
              <dl className="grid gap-4 sm:grid-cols-2">
                <DetailItem
                  label="Email"
                  value={<span className="break-all">{member.email}</span>}
                />
                <DetailItem
                  label="Name"
                  value={
                    member.displayName ?? <span className="text-muted-foreground">Not set</span>
                  }
                />
                <DetailItem
                  label="Account ID"
                  value={<CopyableId value={member.id} label="account ID" />}
                />
                <DetailItem
                  label="Status"
                  value={
                    <Badge variant={statusVariant(member.status)}>
                      {formatStatusLabel(member.status)}
                    </Badge>
                  }
                />
                <DetailItem label="Joined" value={<ActivityTimestamp value={member.createdAt} />} />
                <DetailItem
                  label="Last login"
                  value={<ActivityTimestamp value={member.lastLoginAt} />}
                />
              </dl>
            </MerchantCard>
          </MerchantSection>

          <MerchantSection
            title="Roles"
            description="Permissions are the union of all assigned roles. Changes take effect immediately."
          >
            <MerchantCard icon={<ShieldCheck aria-hidden="true" />} title="Assigned roles">
              {member.roles.length > 0 ? (
                <ul className="grid gap-2">
                  {member.roles.map((role) => (
                    <li
                      key={role.code}
                      className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
                    >
                      <span className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
                        <span className="font-medium">{role.name}</span>
                        <code className="text-xs text-muted-foreground">{role.code}</code>
                      </span>
                      {canAct ? (
                        <MerchantButton
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            openAction({
                              kind: 'revoke-role',
                              roleCode: role.code,
                              roleName: role.name,
                            })
                          }
                        >
                          <ShieldMinus aria-hidden="true" />
                          Revoke
                        </MerchantButton>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">
                  No roles assigned. This account has no store permissions beyond sign-in.
                </p>
              )}
              {canAct && unheldRoles.length > 0 ? (
                <div className="mt-4 flex flex-col gap-2 border-t pt-4 sm:flex-row sm:flex-wrap">
                  <MerchantButton
                    className="w-full sm:w-auto"
                    type="button"
                    variant="outline"
                    onClick={() => openAction({ kind: 'assign-role' })}
                  >
                    <ShieldPlus aria-hidden="true" /> Assign role
                  </MerchantButton>
                </div>
              ) : null}
            </MerchantCard>
          </MerchantSection>

          <MerchantSection
            title="Account access"
            description="Disabling suspends the account immediately and revokes every session."
          >
            <MerchantCard icon={<KeyRound aria-hidden="true" />} title="Access control">
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                {member.status === 'suspended' ? (
                  <MerchantButton
                    className="w-full sm:w-auto"
                    type="button"
                    disabled={!canAct}
                    onClick={() => openAction({ kind: 'reactivate' })}
                  >
                    <UserCheck aria-hidden="true" />
                    Reactivate account
                  </MerchantButton>
                ) : (
                  <MerchantButton
                    className="w-full sm:w-auto"
                    type="button"
                    variant="destructive"
                    disabled={!canAct}
                    onClick={() => openAction({ kind: 'disable' })}
                  >
                    <UserX aria-hidden="true" />
                    Disable account
                  </MerchantButton>
                )}
              </div>
            </MerchantCard>
          </MerchantSection>
        </>
      ) : null}

      {pendingAction && member ? (
        <GovernanceActionDialog
          actionLabel={
            pendingAction.kind === 'assign-role'
              ? 'Assign role'
              : pendingAction.kind === 'revoke-role'
                ? 'Revoke role'
                : pendingAction.kind === 'disable'
                  ? 'Disable account'
                  : 'Reactivate account'
          }
          description={
            pendingAction.kind === 'disable'
              ? 'The staff member immediately loses access to the store workspace. Existing sessions are revoked.'
              : pendingAction.kind === 'reactivate'
                ? 'The staff member regains access to the store workspace with their existing credentials and roles.'
                : pendingAction.kind === 'assign-role'
                  ? 'The role permissions are added to the account immediately.'
                  : 'The role permissions are removed from the account immediately.'
          }
          destructive={pendingAction.kind === 'disable' || pendingAction.kind === 'revoke-role'}
          isSubmitting={actionMutation.isPending}
          onConfirm={confirmAction}
          onOpenChange={closeAction}
          open
          outcome={actionOutcome}
          pendingLabel="Recording access change…"
          requiredPermission="act:staff"
          scopeItems={[
            { label: 'Staff member', value: member.email, mono: false },
            ...(pendingAction.kind === 'revoke-role'
              ? [{ label: 'Role', value: pendingAction.roleName }]
              : []),
            {
              label: 'Result',
              value:
                pendingAction.kind === 'disable'
                  ? 'Account is suspended and sessions revoked'
                  : pendingAction.kind === 'reactivate'
                    ? 'Account returns to active status'
                    : 'Role set changes take effect on the next permission evaluation',
            },
          ]}
          confirmDisabled={
            actionReason.trim().length < 10 ||
            (pendingAction.kind === 'assign-role' && !assignRoleCode)
          }
          layout="columns"
          title={
            pendingAction.kind === 'assign-role'
              ? 'Assign role'
              : pendingAction.kind === 'revoke-role'
                ? `Revoke ${pendingAction.roleName}`
                : pendingAction.kind === 'disable'
                  ? 'Disable staff account'
                  : 'Reactivate staff account'
          }
        >
          {actionOutcome?.status === 'success' ? null : (
            <div className="space-y-4">
              {pendingAction.kind === 'assign-role' ? (
                <FieldSet className="grid gap-2">
                  <FieldLegend variant="label" className="text-xs font-medium">
                    Role to assign
                  </FieldLegend>
                  <div className="grid gap-1 rounded-lg border bg-muted/40 p-3">
                    {unheldRoles.map((role) => (
                      <FieldLabel
                        className="flex min-h-11 sm:min-h-8 cursor-pointer flex-wrap items-center gap-2 text-xs"
                        key={role.code}
                      >
                        <Checkbox
                          checked={assignRoleCode === role.code}
                          disabled={actionMutation.isPending}
                          onCheckedChange={() => setAssignRoleCode(role.code)}
                        />
                        <span>{role.name}</span>
                        <code className="text-muted-foreground">{role.code}</code>
                      </FieldLabel>
                    ))}
                  </div>
                </FieldSet>
              ) : null}
              <Field className="grid gap-2">
                <FieldLabel className="text-xs font-medium" htmlFor="staff-detail-action-reason">
                  Governance reason
                </FieldLabel>
                <Textarea
                  aria-describedby="staff-detail-action-reason-help"
                  className="min-h-24"
                  disabled={actionMutation.isPending}
                  id="staff-detail-action-reason"
                  onChange={(event) => setActionReason(event.target.value)}
                  placeholder="Enter a reason"
                  value={actionReason}
                />
                <FieldDescription id="staff-detail-action-reason-help">
                  At least 10 characters. Saved in the audit log.
                </FieldDescription>
              </Field>
            </div>
          )}
        </GovernanceActionDialog>
      ) : null}
    </MerchantPage>
  );
}
