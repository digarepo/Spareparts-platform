/**
 * Settings directory: addressable sections replacing the long settings
 * document.
 *
 * @remarks
 * - **Scope:** merchant-dashboard `/settings` — a directory of governed
 *   settings sections, each directly addressable at its own route.
 * - **Authority:** section summaries come from the validated settings and
 *   compliance-document contracts; nothing is fabricated while loading.
 * - **Invariants:** contact details are reachable in one tap without
 *   scrolling through documents; verification state is platform-governed
 *   and never editable here.
 */

import type { Route } from './+types/settings';
import { Link } from 'react-router';

import { Badge } from '@spareparts/ui/components/ui/badge';
import {
  Bell,
  ChevronRight,
  Clock,
  FileCheck,
  FileStack,
  MapPin,
  Store,
} from 'lucide-react';

import {
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
} from '../components/page';
import { verificationVariant, VERIFICATION_LABELS } from '../components/settings/settings-editor';
import { can } from '../lib/auth';
import { useMerchantAuth } from '../lib/auth';
import { getMerchantRouteMeta } from '../lib/navigation';
import {
  merchantSettingsQueryOptions,
  useMerchantComplianceDocumentsQuery,
  useMerchantSettingsQuery,
} from '../lib/settings';
import { createMerchantPrefetchLoader } from '../lib/query/prefetch';
import { formatStatusLabel } from '../lib/status';

export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('settings');
}

export const clientLoader = createMerchantPrefetchLoader(() => ({
  warmup: [merchantSettingsQueryOptions()],
}));

interface DirectoryRowProps {
  to: string;
  icon: React.ReactNode;
  label: string;
  summary: string;
  trailing?: React.ReactNode;
}

function DirectoryRow({ to, icon, label, summary, trailing }: DirectoryRowProps) {
  return (
    <li>
      <Link
        to={to}
        className="flex min-h-14 items-center gap-3 px-4 py-3 outline-none transition-colors hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring active:bg-accent"
      >
        <span aria-hidden="true" className="flex-none text-muted-foreground">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{label}</span>
          <span className="block truncate text-xs text-muted-foreground">{summary}</span>
        </span>
        {trailing}
        <ChevronRight aria-hidden="true" className="size-4 flex-none text-muted-foreground" />
      </Link>
    </li>
  );
}

/**
 * Renders the settings directory with live section summaries.
 */
export default function SettingsRoute() {
  const { state } = useMerchantAuth();
  const query = useMerchantSettingsQuery();
  const documentsQuery = useMerchantComplianceDocumentsQuery();
  const settings = query.data;
  const settingsVisible =
    state.status === 'authenticated' && can(state.user.permissions, 'view', 'settings');

  const activeDocumentCount =
    documentsQuery.data?.documents.filter((document) => document.status !== 'superseded').length ??
    null;

  const verificationSummary = settings
    ? (VERIFICATION_LABELS[settings.verificationStatus] ??
      formatStatusLabel(settings.verificationStatus))
    : 'Legal identity, license and verification';

  const contactSummary = settings
    ? [settings.city, settings.contactEmail].filter(Boolean).join(' · ') ||
      'Contact details customers use to reach you'
    : 'Contact details customers use to reach you';

  return (
    <MerchantPage>
      <MerchantPageHeader
        title="Settings"
        description="Store profile, contact details, business verification and compliance documents owned by your business."
        metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
      />
      {query.isError && !settings ? (
        <div className="mb-4 rounded-xl border bg-card p-6" role="alert">
          <p className="text-sm font-medium">Settings summaries are unavailable</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Sections are still reachable below. Check your connection and try again for current
            summaries.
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
      {settingsVisible ? (
        <nav aria-label="Settings sections">
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            <DirectoryRow
              to="/settings/store"
              icon={<Store className="size-5" />}
              label="Store profile and logo"
              summary={settings ? settings.name : 'Customer-facing store presentation'}
            />
            <DirectoryRow
              to="/settings/contact"
              icon={<MapPin className="size-5" />}
              label="Contact and location"
              summary={contactSummary}
            />
            <DirectoryRow
              to="/settings/verification"
              icon={<FileCheck className="size-5" />}
              label="Business verification"
              summary={
                settings
                  ? 'Legal identity and business license'
                  : 'Legal identity, license and verification'
              }
              trailing={
                settings ? (
                  <Badge variant={verificationVariant(settings.verificationStatus)}>
                    {verificationSummary}
                  </Badge>
                ) : undefined
              }
            />
            <DirectoryRow
              to="/settings/documents"
              icon={<FileStack className="size-5" />}
              label="License documents"
              summary={
                activeDocumentCount === null
                  ? 'Private verification evidence'
                  : activeDocumentCount === 0
                    ? 'No documents uploaded yet'
                    : `${activeDocumentCount} active ${
                        activeDocumentCount === 1 ? 'document' : 'documents'
                      }`
              }
            />
            <DirectoryRow
              to="/settings/operating-hours"
              icon={<Clock className="size-5" />}
              label="Operating hours"
              summary="When customers can expect responses and fulfillment"
            />
            <DirectoryRow
              to="/notifications/preferences"
              icon={<Bell className="size-5" />}
              label="Notification preferences"
              summary="Which order and inventory alerts you receive"
            />
          </ul>
        </nav>
      ) : (
        <div className="rounded-xl border bg-card p-6">
          <p className="text-sm font-medium">Settings are restricted</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Your role does not include access to store settings. Ask an owner or administrator to
            make changes.
          </p>
        </div>
      )}
    </MerchantPage>
  );
}
