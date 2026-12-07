/**
 * Defines the read-only platform tenant directory route.
 *
 * @remarks
 * - **Scope:** platform-admin tenant list.
 * - **Authority:** shareable URL state, validated read-only tenant-list queries, and the guarded route inventory.
 * - **Invariants:** the route is read-only, row activation opens tenant detail, no tenant operational actions exist, and unavailable backend data is never fabricated.
 */

import type { PaginationState } from '@tanstack/react-table';
import { RefreshCw } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router';

import { Badge } from '@spareparts/ui/components/ui/badge';

import type { Route } from './+types/tenants';

import { AdminFilterBar } from '../components/filter-bar';
import {
  AdminLastRefreshed,
  AdminPage,
  AdminPageHeader,
  AdminSection,
  AdminButton,
} from '../components/page';
import { AdminTenantListTable } from '../components/tenants';
import { getAdminRouteMeta } from '../lib/navigation';
import { createAdminPrefetchLoader } from '../lib/query/prefetch';
import {
  adminTenantStatuses,
  defaultAdminTenantPageSize,
  adminTenantsQueryOptions,
  parseAdminTenantListSearchParams,
  useAdminTenantsQuery,
} from '../lib/tenants';

/**
 * Provides conservative document metadata for the `tenants` route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('tenants');
}

/**
 * Prefetches the read-only tenant-list query represented by the incoming shareable URL.
 *
 * @remarks
 * The query is warmup-only so authentication loss, backend unavailability, or contract failure
 * remains visible inside the guarded route instead of hiding the entire page behind a loader
 * error. No privileged response data is returned by the loader.
 */
export const clientLoader = createAdminPrefetchLoader((args) => {
  const searchParams = new URL(args.request.url).searchParams;
  return {
    warmup: [adminTenantsQueryOptions(parseAdminTenantListSearchParams(searchParams))],
  };
});

const tenantStatusLabels: Record<string, string> = {
  active: 'Active',
  suspended: 'Suspended',
};

function tenantDetailPath(tenantId: string) {
  return `/tenants/${encodeURIComponent(tenantId)}`;
}

/**
 * Renders the read-only platform tenant directory.
 *
 * @returns The URL-filtered, server-paginated tenant list inside the shared admin shell.
 */
export default function TenantsRoute() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const listState = parseAdminTenantListSearchParams(searchParams);
  const tenantsQuery = useAdminTenantsQuery(listState);
  const hasActiveFilters = Boolean(
    listState.query || listState.status || listState.createdFrom || listState.createdTo,
  );

  const updatePagination = (pagination: PaginationState) => {
    const next = new URLSearchParams(searchParams);
    if (pagination.pageIndex > 0) next.set('page', String(pagination.pageIndex + 1));
    else next.delete('page');

    if (pagination.pageSize !== defaultAdminTenantPageSize) {
      next.set('page_size', String(pagination.pageSize));
    } else {
      next.delete('page_size');
    }
    setSearchParams(next);
  };

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Platform administration"
        title="Tenants"
        description="Read-only platform tenant directory for governance and observability context. Use search and shareable URL filters to narrow tenant records."
        metadata={
          <>
            <Badge variant="secondary">Read-only</Badge>
            <Badge variant="secondary">Platform scope</Badge>
            <AdminLastRefreshed refreshedAt={tenantsQuery.dataUpdatedAt || undefined} />
          </>
        }
        actions={
          <AdminButton
            disabled={tenantsQuery.isFetching}
            onClick={() => void tenantsQuery.refetch()}
            type="button"
            variant="outline"
          >
            <RefreshCw
              aria-hidden="true"
              className={tenantsQuery.isFetching ? 'animate-spin' : undefined}
            />
            {tenantsQuery.isFetching ? 'Refreshing…' : 'Refresh'}
          </AdminButton>
        }
      />

      <AdminSection
        title="Tenant directory"
        description="Tenant identity and lifecycle summary. Select a row to open the read-only tenant detail route."
      >
        <div className="space-y-3">
          <AdminFilterBar
            filters={[
              {
                type: 'select',
                key: 'status',
                label: 'Status',
                allLabel: 'All statuses',
                options: adminTenantStatuses.map((status) => ({
                  value: status,
                  label: tenantStatusLabels[status] ?? status,
                })),
              },
              { type: 'date-range', key: 'created', label: 'Created date' },
            ]}
            search={{
              key: 'q',
              label: 'Search tenants',
              placeholder: 'Search by tenant name or ID',
            }}
          />
          <AdminTenantListTable
            data={tenantsQuery.data}
            dataUpdatedAt={tenantsQuery.dataUpdatedAt}
            error={tenantsQuery.error}
            hasActiveFilters={hasActiveFilters}
            isError={tenantsQuery.isError}
            isPending={tenantsQuery.isPending}
            onOpenTenant={(tenant) => navigate(tenantDetailPath(tenant.id))}
            onPaginationChange={updatePagination}
            onRetry={() => void tenantsQuery.refetch()}
            pageIndex={listState.pageIndex}
            pageSize={listState.pageSize}
          />
        </div>
      </AdminSection>
    </AdminPage>
  );
}
