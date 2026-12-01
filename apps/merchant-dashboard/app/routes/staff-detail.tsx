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
import { ArrowLeft, KeyRound, ShieldMinus, ShieldPlus, UserX, UserCheck } from 'lucide-react';
import { Link, useParams } from 'react-router';

import { Badge, Checkbox, FieldDescription, Textarea } from '@spareparts/ui';

import type { Route } from './+types/staff-detail';

import {
  GovernanceActionDialog,
  type GovernanceActionOutcome,
} from '../components/governance/governance-action-dialog';
import {
  CopyableId,
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
  MerchantButton,
} from '../components/page';
import { MerchantRouteErrorBoundary } from '../components/states/merchant-route-error-boundary';
import { ActivityTimestamp } from '@spareparts/ui';
import { ApiError } from '../lib/api';
import { can, useMerchantAuth } from '../lib/auth';
import { getAdminRouteMeta } from '../lib/navigation';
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
    return { status: 'error', title: 'Action failed', description, correlationId: error.correlationId };
  }
  return { status: 'error', title: 'Action failed', description: 'The request could not be completed.' };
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
        ? { kind: 'assign-role' as const, staffId: member.id, roleCode: assignRoleCode, reason: actionReason.trim() }
        : pendingAction.kind === 'revoke-role'
          ? { kind: 'revoke-role' as const, staffId: member.id, roleCode: pendingAction.roleCode, reason: actionReason.trim() }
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
        description={member?.displayName ? member.email : 'Staff account detail and access governance.'}
        metadata={
          <>
            {member ? <Badge variant={statusVariant(member.status)}>{formatStatusLabel(member.status)}</Badge> : null}
            <MerchantLastRefreshed refreshedAt={detailQuery.dataUpdatedAt || undefined} />
          </>
        }
      />

      {detailQuery.isError ? (
        <MerchantSection>
          <p className="text-sm text-muted-foreground">
            The staff detail could not be loaded. It may have been removed, or the service is
            unavailable. Return to the staff directory and retry.
          </p>
        </MerchantSection>
      ) : null}

      {member ? (
        <>
          <MerchantSection title="Identity" description="Account identity and activity.">
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">Email</dt>
                <dd className="break-all">{member.email}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Account ID</dt>
                <dd><CopyableId value={member.id} label="account ID" /></dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Joined</dt>
                <dd><ActivityTimestamp value={member.createdAt} /></dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Last login</dt>
                <dd><ActivityTimestamp value={member.lastLoginAt} /></dd>
              </div>
            </dl>
          </MerchantSection>

          <MerchantSection
            title="Roles"
            description="Permissions are the union of all assigned roles. Changes take effect immediately."
            actions={
              canAct && unheldRoles.length > 0 ? (
                <MerchantButton type="button" variant="outline" size="sm" onClick={() => openAction({ kind: 'assign-role' })}>
                  <ShieldPlus aria-hidden="true" />
                  Assign role
                </MerchantButton>
              ) : undefined
            }
          >
            {member.roles.length > 0 ? (
              <ul className="grid gap-2">
                {member.roles.map((role) => (
                  <li
                    key={role.code}
                    className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium">{role.name}</span>
                      <code className="text-xs text-muted-foreground">{role.code}</code>
                    </span>
                    {canAct ? (
                      <MerchantButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => openAction({ kind: 'revoke-role', roleCode: role.code, roleName: role.name })}
                      >
                        <ShieldMinus aria-hidden="true" />
                        Revoke
                      </MerchantButton>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                No roles assigned. This account has no store permissions beyond sign-in.
              </p>
            )}
          </MerchantSection>

          <MerchantSection
            title="Account access"
            description="Disabling suspends the account immediately and revokes every session."
          >
            {member.status === 'suspended' ? (
              <MerchantButton
                type="button"
                variant="outline"
                disabled={!canAct}
                onClick={() => openAction({ kind: 'reactivate' })}
              >
                <UserCheck aria-hidden="true" />
                Reactivate account
              </MerchantButton>
            ) : (
              <MerchantButton
                type="button"
                variant="destructive"
                disabled={!canAct}
                onClick={() => openAction({ kind: 'disable' })}
              >
                <UserX aria-hidden="true" />
                Disable account
              </MerchantButton>
            )}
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
                <fieldset className="grid gap-2">
                  <legend className="text-xs font-medium">Role to assign</legend>
                  <div className="grid gap-1 rounded-lg border bg-muted/40 p-3">
                    {unheldRoles.map((role) => (
                      <label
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
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : null}
              <div className="grid gap-2">
                <label className="text-xs font-medium" htmlFor="staff-detail-action-reason">
                  Governance reason
                </label>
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
              </div>
            </div>
          )}
        </GovernanceActionDialog>
      ) : null}
    </MerchantPage>
  );
}
