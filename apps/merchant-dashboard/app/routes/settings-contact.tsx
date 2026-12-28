/** Contact and location settings section. */

import { Link } from 'react-router';
import type { Route } from './+types/settings-contact';

import {
  DetailItem,
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
} from '../components/page';
import { MerchantButton } from '../components/page/merchant-button';
import { useSettingsEditor } from '../components/settings/settings-editor';
import { can } from '../lib/auth';
import { useMerchantAuth } from '../lib/auth';
import { formatDateTime } from '../lib/format';
import { getMerchantRouteMeta } from '../lib/navigation';
import {
  merchantSettingsQueryOptions,
  useMerchantSettingsQuery,
  useMerchantUpdateSettingsMutation,
} from '../lib/settings';
import { createMerchantPrefetchLoader } from '../lib/query/prefetch';

export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('settings');
}

export const clientLoader = createMerchantPrefetchLoader(() => ({
  warmup: [merchantSettingsQueryOptions()],
}));

/**
 * Renders the public business contact details customers use to reach the
 * merchant, with the governed edit flow.
 */
export default function SettingsContactRoute() {
  const { state } = useMerchantAuth();
  const query = useMerchantSettingsQuery();
  const mutation = useMerchantUpdateSettingsMutation();
  const settings = query.data;
  const canAct = state.status === 'authenticated' && can(state.user.permissions, 'act', 'settings');
  const { openDialog, editorDialog } = useSettingsEditor(settings, mutation, () => {
    void query.refetch();
  });

  return (
    <MerchantPage>
      <MerchantPageHeader
        eyebrow={
          <Link
            to="/settings"
            className="outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
          >
            Settings
          </Link>
        }
        title="Contact and location"
        description="Public business contact details customers use to reach you."
        metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
      />
      {query.isPending && !settings ? (
        <div className="rounded-xl border bg-card p-6 text-xs text-muted-foreground" role="status">
          Loading contact details.
        </div>
      ) : null}
      {query.isError && !settings ? (
        <div className="rounded-xl border bg-card p-6" role="alert">
          <p className="text-sm font-medium">Contact details are unavailable</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Unverified information is not shown. Check your connection and try again.
          </p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="mt-4 min-h-11 rounded-lg border border-border px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
          >
            Try again
          </button>
        </div>
      ) : null}
      {settings ? (
        <MerchantSection
          title="Public contact details"
          actions={
            canAct ? (
              <MerchantButton variant="outline" onClick={() => openDialog('contact')}>
                Edit
              </MerchantButton>
            ) : undefined
          }
        >
          <dl className="grid gap-3 sm:grid-cols-2">
            <DetailItem label="Contact email" value={settings.contactEmail ?? 'Not set'} />
            <DetailItem label="Contact phone" value={settings.contactPhone ?? 'Not set'} />
            <DetailItem label="Address" value={settings.addressLine ?? 'Not set'} />
            <DetailItem label="City" value={settings.city ?? 'Not set'} />
            <DetailItem label="Subcity or woreda" value={settings.subcity ?? 'Not set'} />
            <DetailItem label="Last updated" value={formatDateTime(settings.updatedAt)} />
          </dl>
        </MerchantSection>
      ) : null}
      {editorDialog}
    </MerchantPage>
  );
}
