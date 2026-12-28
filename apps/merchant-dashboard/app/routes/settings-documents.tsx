/** License documents settings section. */

import { Link } from 'react-router';
import type { Route } from './+types/settings-documents';

import {
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
} from '../components/page';
import { LicenseDocumentsPanel } from '../components/settings/license-documents-panel';
import { can } from '../lib/auth';
import { useMerchantAuth } from '../lib/auth';
import { getMerchantRouteMeta } from '../lib/navigation';
import { useMerchantSettingsQuery } from '../lib/settings';

export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('settings');
}

/**
 * Renders scanned licensing evidence uploaded for platform verification
 * review. Documents are private and never shown to customers.
 */
export default function SettingsDocumentsRoute() {
  const { state } = useMerchantAuth();
  const query = useMerchantSettingsQuery();
  const canAct = state.status === 'authenticated' && can(state.user.permissions, 'act', 'settings');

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
        title="License documents"
        description="Scanned licensing evidence uploaded for platform verification review. Documents are private and never shown to customers."
        metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
      />
      <div className="rounded-xl border border-border bg-card p-4 sm:p-6">
        <LicenseDocumentsPanel canAct={canAct} />
      </div>
    </MerchantPage>
  );
}
