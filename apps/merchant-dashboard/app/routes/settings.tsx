/** Tenant settings route: bounded tenant-owned store profile governance. */

import { useState } from 'react';
import type { Route } from './+types/settings';

import { Input, Label, Textarea } from '@spareparts/ui';

import { GovernanceActionDialog, type GovernanceActionOutcome } from '../components/governance';
import { MerchantButton } from '../components/page/merchant-button';
import { DetailItem, MerchantLastRefreshed, MerchantPage, MerchantPageHeader, MerchantSection } from '../components/page';
import { can } from '../lib/auth';
import { useMerchantAuth } from '../lib/auth';
import { describeAdminError } from '../lib/errors/error-view';
import { formatDateTime } from '../lib/format';
import { getMerchantRouteMeta } from '../lib/navigation';
import { merchantSettingsQueryOptions, useMerchantSettingsQuery, useMerchantUpdateSettingsMutation } from '../lib/settings';
import { createMerchantPrefetchLoader } from '../lib/query/prefetch';

export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('settings');
}

export const clientLoader = createMerchantPrefetchLoader(() => ({
  warmup: [merchantSettingsQueryOptions()],
}));

function failureOutcome(error: unknown): GovernanceActionOutcome {
  const view = describeAdminError(error);
  return { status: 'error', title: 'Update failed', description: view.description, correlationId: view.correlationId };
}

export default function SettingsRoute() {
  const { state } = useMerchantAuth();
  const query = useMerchantSettingsQuery();
  const mutation = useMerchantUpdateSettingsMutation();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState<GovernanceActionOutcome | null>(null);

  const settings = query.data;
  const canAct = state.status === 'authenticated' && can(state.user.permissions, 'act', 'settings');
  const reasonValid = reason.trim().length >= 10;

  function openDialog() {
    if (!settings) return;
    setName(settings.name);
    setDescription(settings.description ?? '');
    setReason('');
    setOutcome(null);
    setDialogOpen(true);
  }

  function confirmUpdate() {
    mutation.mutate(
      {
        name: name.trim(),
        description: description.trim() ? description.trim() : null,
        reason: reason.trim(),
      },
      {
        onSuccess: (result) => {
          setOutcome({
            status: 'success',
            title: 'Settings updated',
            description: 'The store profile update was recorded.',
            auditReference: result.auditReference,
            correlationId: result.correlationId,
          });
          void query.refetch();
        },
        onError: (error) => setOutcome(failureOutcome(error)),
      },
    );
  }

  return <MerchantPage>
    <MerchantPageHeader
      title="Settings"
      description="Store profile settings owned by your business. Platform-governed account state is not editable here."
      metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
      actions={canAct && settings ? <MerchantButton onClick={openDialog}>Edit store profile</MerchantButton> : undefined}
    />
    {query.isPending && !settings ? (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground" role="status">Loading settings.</div>
    ) : null}
    {query.isError && !settings ? (
      <p role="alert">Settings are unavailable. Unverified information is not shown.</p>
    ) : null}
    {settings ? (
      <MerchantSection title="Store profile">
        <dl className="grid gap-3 sm:grid-cols-2">
          <DetailItem label="Store name" value={settings.name} />
          <DetailItem label="Last updated" value={formatDateTime(settings.updatedAt)} />
          <DetailItem label="Description" value={settings.description ?? 'Not set'} />
        </dl>
      </MerchantSection>
    ) : null}
    <GovernanceActionDialog
      actionLabel="Save store profile"
      confirmDisabled={!reasonValid || !name.trim()}
      description="Updates the store profile for your business. The change is recorded with your identity, reason, and before and after values."
      isSubmitting={mutation.isPending}
      onConfirm={confirmConfirmGuarded}
      onOpenChange={setDialogOpen}
      open={dialogOpen}
      outcome={outcome}
      pendingLabel="Saving…"
      requiredPermission="act:settings"
      scopeItems={settings ? [
        { label: 'Store', value: settings.name },
        { label: 'Changed fields', value: changedFieldsLabel(settings.name, settings.description ?? '', name, description) },
      ] : []}
      title="Edit store profile"
    >
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="settings-name">Store name</Label>
          <Input id="settings-name" maxLength={200} onChange={(event) => setName(event.target.value)} value={name} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="settings-description">Description</Label>
          <Textarea
            id="settings-description"
            maxLength={2000}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Describe your store for customers."
            rows={4}
            value={description}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="settings-reason">Reason</Label>
          <Textarea
            id="settings-reason"
            maxLength={1000}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Explain why this change is being made (at least 10 characters)."
            rows={2}
            value={reason}
          />
        </div>
      </div>
    </GovernanceActionDialog>
  </MerchantPage>;

  function confirmConfirmGuarded() {
    if (!reasonValid || !name.trim()) return;
    confirmUpdate();
  }
}

function changedFieldsLabel(currentName: string, currentDescription: string, nextName: string, nextDescription: string): string {
  const changed: string[] = [];
  if (nextName.trim() !== currentName) changed.push('Store name');
  if (nextDescription.trim() !== currentDescription.trim()) changed.push('Description');
  return changed.length ? changed.join(', ') : 'No changes yet';
}
