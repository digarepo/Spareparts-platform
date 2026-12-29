/** Business verification settings section: legal identity and license. */

import { Link } from 'react-router';
import type { Route } from './+types/settings-verification';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { FieldDescription } from '@spareparts/ui/components/ui/field';

import {
  DetailItem,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
} from '../components/page';
import { MerchantButton } from '../components/page/merchant-button';
import {
  useSettingsEditor,
  businessFormLabel,
  verificationVariant,
  VERIFICATION_LABELS,
} from '../components/settings/settings-editor';
import { can } from '../lib/auth';
import { useMerchantAuth } from '../lib/auth';
import { formatDate } from '../lib/format';
import { getMerchantRouteMeta } from '../lib/navigation';
import {
  merchantSettingsQueryOptions,
  useMerchantSettingsQuery,
  useMerchantUpdateSettingsMutation,
} from '../lib/settings';
import { createMerchantPrefetchLoader } from '../lib/query/prefetch';
import { formatStatusLabel } from '../lib/status';

export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('settings');
}

export const clientLoader = createMerchantPrefetchLoader(() => ({
  warmup: [merchantSettingsQueryOptions()],
}));

/**
 * Renders the registered legal identity and business license with platform
 * verification state and the governed edit flows.
 */
export default function SettingsVerificationRoute() {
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
        title="Business verification"
        description="Registered business identity and licensing for Ethiopian merchant compliance. Platform-governed verification state is not editable here."
      />
      {query.isPending && !settings ? (
        <div className="rounded-xl border bg-card p-6 text-xs text-muted-foreground" role="status">
          Loading verification details.
        </div>
      ) : null}
      {query.isError && !settings ? (
        <div className="rounded-xl border bg-card p-6" role="alert">
          <p className="text-sm font-medium">Verification details are unavailable</p>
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
            title="Legal identity"
            description="Registered business identity for Ethiopian merchant compliance. Editing these fields resets licensing verification until platform review."
            actions={
              canAct ? (
                <MerchantButton variant="outline" onClick={() => openDialog('legal')}>
                  Edit
                </MerchantButton>
              ) : undefined
            }
          >
            <div className="rounded-xl border bg-card p-4 sm:p-5">
              <dl className="grid gap-3 sm:grid-cols-2">
                <DetailItem label="Legal business name" value={settings.legalName ?? 'Not set'} />
                <DetailItem
                  label="Business form"
                  value={
                    settings.businessForm ? businessFormLabel(settings.businessForm) : 'Not set'
                  }
                />
                <DetailItem label="TIN" value={settings.tinNumber ?? 'Not set'} />
                <DetailItem
                  label="Commercial registration number"
                  value={settings.commercialRegistrationNumber ?? 'Not set'}
                />
              </dl>
            </div>
          </MerchantSection>

          <MerchantSection
            title="Business license"
            description="License details and platform verification state. Verification is performed by the platform against your declared license data."
            actions={
              canAct ? (
                <MerchantButton variant="outline" onClick={() => openDialog('license')}>
                  Edit
                </MerchantButton>
              ) : undefined
            }
          >
            <div className="rounded-xl border bg-card p-4 sm:p-5">
              <dl className="grid gap-3 sm:grid-cols-2">
                <DetailItem
                  label="License number"
                  value={settings.businessLicenseNumber ?? 'Not set'}
                />
                <DetailItem
                  label="License valid until"
                  value={
                    settings.licenseRenewedUntil
                      ? formatDate(settings.licenseRenewedUntil)
                      : 'Not set'
                  }
                />
                <DetailItem
                  label="Verification status"
                  value={
                    <Badge variant={verificationVariant(settings.verificationStatus)}>
                      {VERIFICATION_LABELS[settings.verificationStatus] ??
                        formatStatusLabel(settings.verificationStatus)}
                    </Badge>
                  }
                />
              </dl>
              {settings.verificationStatus !== 'verified' ? (
                <FieldDescription className="mt-3">
                  Complete your legal identity and license details accurately. Platform verification
                  confirms your business is licensed in Ethiopia before customers see a verified
                  badge.
                </FieldDescription>
              ) : null}
            </div>
          </MerchantSection>
        </>
      ) : null}
      {editorDialog}
    </MerchantPage>
  );
}
