/** Store profile and logo settings section. */

import { Link } from 'react-router';
import type { Route } from './+types/settings-store';

import {
  DetailItem,
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
} from '../components/page';
import { MerchantButton } from '../components/page/merchant-button';
import { MerchantLogoSection } from '../components/page/merchant-logo-section';
import { useSettingsEditor } from '../components/settings/settings-editor';
import { can } from '../lib/auth';
import { useMerchantAuth } from '../lib/auth';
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
 * Renders the customer-facing store identity and brand logo with their
 * governed edit flows.
 */
export default function SettingsStoreRoute() {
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
        title="Store profile and logo"
        description="The customer-facing store presentation shown on your public merchant profile."
        metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
      />
      {query.isPending && !settings ? (
        <div className="rounded-xl border bg-card p-6 text-xs text-muted-foreground" role="status">
          Loading settings.
        </div>
      ) : null}
      {query.isError && !settings ? (
        <div className="rounded-xl border bg-card p-6" role="alert">
          <p className="text-sm font-medium">Store profile is unavailable</p>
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
        <>
          <MerchantSection
            title="Store identity"
            actions={
              canAct ? (
                <MerchantButton variant="outline" onClick={() => openDialog('identity')}>
                  Edit
                </MerchantButton>
              ) : undefined
            }
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              <DetailItem label="Store name" value={settings.name} />
              <DetailItem label="Description" value={settings.description ?? 'Not set'} />
            </dl>
          </MerchantSection>

          <MerchantLogoSection
            logoUrl={settings.logoUrl}
            storeName={settings.name}
            canAct={canAct}
          />
        </>
      ) : null}
      {editorDialog}
    </MerchantPage>
  );
}
