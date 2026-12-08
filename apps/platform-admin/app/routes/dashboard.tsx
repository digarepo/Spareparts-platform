/**
 * Defines the read-only platform observability dashboard route.
 *
 * @remarks
 * - **Scope:** platform-admin dashboard.
 * - **Authority:** validated read-only dashboard queries and the authoritative route inventory.
 * - **Invariants:** the route renders inside the admin shell, loader prefetch remains read-only, unavailable capabilities are explicit, and no tenant mutation actions exist.
 */

import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';

import type { Route } from './+types/dashboard';

import {
  DashboardAssuranceWidget,
  IncidentsWidget,
  PaymentsReliabilityWidget,
  PlatformHealthWidget,
  SearchHealthWidget,
  TenantStatusWidget,
  useDashboardIncidents,
} from '../components/dashboard';
import { AdminPage, AdminPageHeader, AdminSection, AdminButton } from '../components/page';
import { DegradedDataBanner } from '../components/states/degraded-data-banner';
import {
  paymentsReliabilityQueryOptions,
  platformHealthSummaryQueryOptions,
  searchHealthSummaryQueryOptions,
  tenantStatusCountsQueryOptions,
} from '../lib/dashboard';
import { getAdminRouteMeta } from '../lib/navigation';
import { adminQueryKeys } from '../lib/query/keys';
import { createAdminPrefetchLoader } from '../lib/query/prefetch';

/**
 * Provides conservative document metadata for the dashboard route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('dashboard');
}

/**
 * Prefetches primary read-only dashboard queries without serializing privileged data.
 *
 * @remarks
 * Queries are warmup-only so unauthenticated or degraded deep links still render the guarded
 * route boundary and widget-level failure states instead of hiding the entire page behind a
 * loader error.
 */
export const clientLoader = createAdminPrefetchLoader(() => ({
  warmup: [
    platformHealthSummaryQueryOptions(),
    searchHealthSummaryQueryOptions(),
    tenantStatusCountsQueryOptions(),
    paymentsReliabilityQueryOptions(),
  ],
}));

/**
 * Renders the read-only platform observability dashboard.
 *
 * @returns The dashboard widget grid composed inside the shared admin shell.
 */
export default function DashboardRoute() {
  const queryClient = useQueryClient();
  const { incidents } = useDashboardIncidents();

  return (
    <AdminPage
      banner={
        incidents.length > 0 ? (
          <DegradedDataBanner
            kind="partial"
            title="Degraded dependencies reported"
            description={`${incidents.length} current dependency or observability signal${incidents.length === 1 ? ' requires' : 's require'} attention. Details are shown in the incidents widget; no hidden fallback data is used.`}
          />
        ) : null
      }
    >
      <AdminPageHeader
        eyebrow="Platform administration"
        title="Dashboard"
        description="Read-only platform observability across health, tenants, payments, and search. Missing backend capabilities are shown explicitly rather than replaced with guessed data."
        metadata={
          <>
            <Badge variant="secondary">Read-only</Badge>
            <Badge variant="secondary">Platform scope</Badge>
          </>
        }
        actions={
          <AdminButton
            type="button"
            variant="outline"
            onClick={() =>
              void queryClient.invalidateQueries({ queryKey: adminQueryKeys.dashboard() })
            }
          >
            <RefreshCw aria-hidden="true" />
            Refresh
          </AdminButton>
        }
      />

      <AdminSection
        title="Operational posture"
        description="Current platform dependency and search-health signals reported by available backend boundaries."
        contentClassName="grid gap-4 md:grid-cols-2 xl:grid-cols-3"
      >
        <PlatformHealthWidget />
        <SearchHealthWidget />
        <IncidentsWidget />
      </AdminSection>

      <AdminSection
        title="Platform oversight"
        description="Aggregated tenant and payment posture. These widgets fail closed when privacy-safe backend contracts are not yet available."
        contentClassName="grid gap-4 md:grid-cols-2 xl:grid-cols-3"
      >
        <TenantStatusWidget />
        <PaymentsReliabilityWidget />
        <DashboardAssuranceWidget />
      </AdminSection>
    </AdminPage>
  );
}
