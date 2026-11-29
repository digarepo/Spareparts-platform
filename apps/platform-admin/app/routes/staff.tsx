/**
 * Defines the read-only platform staff directory route.
 *
 * @remarks
 * - **Scope:** platform-admin staff list.
 * - **Authority:** shareable URL state, validated read-only staff-list queries, and the guarded route inventory.
 * - **Invariants:** the route is read-only, staff credentials and secrets are never rendered, and unavailable backend data is never fabricated.
 */

import type { PaginationState } from '@tanstack/react-table';
import { RefreshCw } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router';

import { Badge, Button } from '@spareparts/ui';

import type { Route } from './+types/staff';

import { AdminFilterBar } from '../components/filter-bar';
import { AdminLastRefreshed, AdminPage, AdminPageHeader, AdminSection } from '../components/page';
import { AdminStaffListTable } from '../components/staff';
import { getAdminRouteMeta } from '../lib/navigation';
import { createAdminPrefetchLoader } from '../lib/query/prefetch';
import {
  adminStaffStatuses,
  defaultAdminStaffPageSize,
  adminStaffQueryOptions,
  parseAdminStaffListSearchParams,
  useAdminStaffQuery,
} from '../lib/staff';

/**
 * Provides conservative document metadata for the `staff` route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Inventory-backed title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('staff');
}

/**
 * Prefetches the read-only staff-list query represented by the incoming shareable URL.
 *
 * @remarks
 * The query is warmup-only so authentication loss, backend unavailability, or contract failure
 * remains visible inside the guarded route instead of hiding the entire page behind a loader
 * error. No privileged response data is returned by the loader.
 */
export const clientLoader = createAdminPrefetchLoader((args) => {
  const searchParams = new URL(args.request.url).searchParams;
  return {
    warmup: [adminStaffQueryOptions(parseAdminStaffListSearchParams(searchParams))],
  };
});

const staffStatusLabels: Record<string, string> = {
  active: 'Active',
  suspended: 'Suspended',
  closed: 'Closed',
};

/**
 * Builds the staff detail route path for one account identifier.
 *
 * @param staffId - Staff account identifier from the validated list row.
 * @returns Encoded staff detail path.
 */
function staffDetailPath(staffId: string) {
  return `/staff/${encodeURIComponent(staffId)}`;
}

/**
 * Renders the read-only platform staff directory.
 *
 * @returns The URL-filtered, server-paginated staff list inside the shared admin shell.
 */
export default function StaffRoute() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const listState = parseAdminStaffListSearchParams(searchParams);
  const staffQuery = useAdminStaffQuery(listState);
  const hasActiveFilters = Boolean(listState.query || listState.role || listState.status);
  const roleOptions = [...(staffQuery.data?.filters.roles ?? [])];
  if (listState.role && !roleOptions.some((role) => role.code === listState.role)) {
    roleOptions.push({ code: listState.role, name: listState.role });
  }

  const updatePagination = (pagination: PaginationState) => {
    const next = new URLSearchParams(searchParams);
    if (pagination.pageIndex > 0) next.set('page', String(pagination.pageIndex + 1));
    else next.delete('page');

    if (pagination.pageSize !== defaultAdminStaffPageSize) {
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
        title="Platform staff"
        description="Read-only platform staff directory for access posture and account visibility. Use search and shareable URL filters to narrow staff records."
        metadata={
          <>
            <Badge variant="secondary">Read-only</Badge>
            <Badge variant="secondary">Platform scope</Badge>
            <AdminLastRefreshed refreshedAt={staffQuery.dataUpdatedAt || undefined} />
          </>
        }
        actions={
          <Button
            disabled={staffQuery.isFetching}
            onClick={() => void staffQuery.refetch()}
            type="button"
            variant="outline"
          >
            <RefreshCw
              aria-hidden="true"
              className={staffQuery.isFetching ? 'animate-spin' : undefined}
            />
            {staffQuery.isFetching ? 'Refreshing…' : 'Refresh'}
          </Button>
        }
      />

      <AdminSection
        title="Staff directory"
        description="Platform staff identity, role assignments, account status, and last successful login."
      >
        <div className="space-y-3">
          <AdminFilterBar
            filters={[
              {
                type: 'select',
                key: 'role',
                label: 'Role',
                allLabel: 'All roles',
                options: roleOptions.map((role) => ({
                  value: role.code,
                  label: role.name,
                })),
              },
              {
                type: 'select',
                key: 'status',
                label: 'Status',
                allLabel: 'All statuses',
                options: adminStaffStatuses.map((status) => ({
                  value: status,
                  label: staffStatusLabels[status] ?? status,
                })),
              },
            ]}
            search={{
              key: 'q',
              label: 'Search staff',
              placeholder: 'Search by email or account ID',
            }}
          />
          <AdminStaffListTable
            data={staffQuery.data}
            dataUpdatedAt={staffQuery.dataUpdatedAt}
            error={staffQuery.error}
            hasActiveFilters={hasActiveFilters}
            isError={staffQuery.isError}
            isPending={staffQuery.isPending}
            onOpenStaff={(member) => navigate(staffDetailPath(member.id))}
            onPaginationChange={updatePagination}
            onRetry={() => void staffQuery.refetch()}
            pageIndex={listState.pageIndex}
            pageSize={listState.pageSize}
          />
        </div>
      </AdminSection>
    </AdminPage>
  );
}
