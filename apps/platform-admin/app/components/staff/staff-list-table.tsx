/**
 * Provides the read-only responsive platform-staff directory presentation.
 *
 * @remarks
 * - **Scope:** platform-admin staff list presentation.
 * - **Authority:** caller-validated staff rows and server pagination/filter state.
 * - **Invariants:** no staff mutation actions exist here, sensitive credentials are never rendered, and server-filtered rows are not locally re-filtered.
 */

import type { PaginationState } from '@tanstack/react-table';
import { SearchX, ShieldCheck } from 'lucide-react';

import { Badge } from '@spareparts/ui';

import { formatAuditTimestamp, toAuditIsoTimestamp } from '../../lib/audit';
import { evaluateAdminDataDegradation } from '../../lib/errors/degraded-data';
import { describeAdminError } from '../../lib/errors/error-view';
import {
  adminStaffPageSizeOptions,
  type AdminStaffListItem,
  type AdminStaffListResponse,
} from '../../lib/staff';
import { createAdminDataTableColumnHelper } from '../../lib/table/admin-table-features';
import { AdminDataTable } from '../data-table/admin-data-table';
import { AdminDataDegradedBanner } from '../states/admin-data-degraded-banner';

const columnHelper = createAdminDataTableColumnHelper<AdminStaffListItem>();

function formatStatusLabel(status: string) {
  const normalized = status.trim().replace(/[-_]+/g, ' ');
  return normalized ? normalized.replace(/\b\w/g, (letter) => letter.toUpperCase()) : 'Unknown';
}

function statusVariant(status: string): 'secondary' | 'destructive' | 'outline' {
  const normalized = status.trim().toLowerCase();
  if (normalized === 'active') return 'secondary';
  if (normalized === 'suspended' || normalized === 'closed') return 'destructive';
  return 'outline';
}

/** Read-only staff directory columns required by the route contract. */
export const adminStaffListColumns = columnHelper.columns([
  columnHelper.accessor('email', {
    header: 'Email',
    cell: ({ getValue }) => <span className="font-medium break-all">{getValue()}</span>,
    meta: { label: 'Email', mobilePriority: 'primary', minWidth: '16rem' },
  }),
  columnHelper.accessor('id', {
    header: 'Account ID',
    cell: ({ getValue }) => (
      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all">
        {getValue()}
      </code>
    ),
    meta: { label: 'Account ID', mobilePriority: 'secondary', minWidth: '13rem' },
  }),
  columnHelper.accessor('roles', {
    header: 'Roles',
    cell: ({ getValue }) => {
      const roles = getValue();
      return roles.length ? (
        <div className="flex min-w-0 flex-wrap gap-1.5">
          {roles.map((role) => (
            <Badge key={role.code} variant="outline">
              {role.name}
            </Badge>
          ))}
        </div>
      ) : (
        <span className="text-muted-foreground">No roles assigned</span>
      );
    },
    meta: { label: 'Roles', mobilePriority: 'secondary', minWidth: '14rem' },
  }),
  columnHelper.accessor('status', {
    header: 'Status',
    cell: ({ getValue }) => (
      <Badge variant={statusVariant(getValue())}>{formatStatusLabel(getValue())}</Badge>
    ),
    meta: { label: 'Status', mobilePriority: 'secondary', minWidth: '8rem' },
  }),
  columnHelper.accessor('lastLoginAt', {
    header: 'Last login',
    cell: ({ getValue }) => {
      const value = getValue();
      const iso = value ? toAuditIsoTimestamp(value) : undefined;
      const label = value ? formatAuditTimestamp(value) : undefined;
      return iso && label ? (
        <time dateTime={iso}>{label}</time>
      ) : (
        <span className="text-muted-foreground">Not recorded</span>
      );
    },
    meta: { label: 'Last login', mobilePriority: 'secondary', minWidth: '13rem' },
  }),
]);

/** Properties for the read-only platform-staff directory table. */
export interface AdminStaffListTableProps {
  /** Validated response for the current server-side filter/page state. */
  data?: AdminStaffListResponse;
  /** Whether the current query has no verified response yet. */
  isPending: boolean;
  /** Whether the latest query failed. */
  isError: boolean;
  /** Normalized query failure. */
  error: unknown;
  /** TanStack Query timestamp for the last successful response. */
  dataUpdatedAt: number;
  /** Retry callback for retryable unavailable/stale states. */
  onRetry: () => void;
  /** Current zero-based page index. */
  pageIndex: number;
  /** Current rows-per-page value. */
  pageSize: number;
  /** Whether any server-side filter is active. */
  hasActiveFilters: boolean;
  /** Server pagination change handler owned by the route URL. */
  onPaginationChange: (pagination: PaginationState) => void;
  /** Read-only navigation handler for staff detail. */
  onOpenStaff: (staff: AdminStaffListItem) => void;
}

function StaffTableEmptyState({
  error,
  hasActiveFilters,
}: {
  error: unknown;
  hasActiveFilters: boolean;
}) {
  if (error) {
    const view = describeAdminError(error);
    return (
      <div className="mx-auto max-w-md space-y-1 px-4" role="status">
        <ShieldCheck aria-hidden="true" className="mx-auto mb-2 size-4 text-muted-foreground" />
        <p className="font-medium text-foreground">{view.title}</p>
        <p>{view.description}</p>
        {view.correlationId ? (
          <p className="font-mono text-xs break-all">Reference: {view.correlationId}</p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md space-y-1 px-4">
      <SearchX aria-hidden="true" className="mx-auto mb-2 size-4 text-muted-foreground" />
      <p className="font-medium text-foreground">No staff found</p>
      <p>
        {hasActiveFilters
          ? 'No platform staff match the current search and filters. Adjust or reset the filters.'
          : 'No platform staff accounts are currently available from the staff directory.'}
      </p>
    </div>
  );
}

/**
 * Renders the read-only platform staff directory using the shared responsive admin data table.
 *
 * @param props - Component props.
 * @param props.data - Validated response for the current server-side filter/page state.
 * @param props.isPending - Whether the current query has no verified response yet.
 * @param props.isError - Whether the latest query failed.
 * @param props.error - Normalized query failure.
 * @param props.dataUpdatedAt - TanStack Query timestamp for the last successful response.
 * @param props.onRetry - Retry callback for retryable unavailable/stale states.
 * @param props.pageIndex - Current zero-based page index.
 * @param props.pageSize - Current rows-per-page value.
 * @param props.hasActiveFilters - Whether any server-side filter is active.
 * @param props.onPaginationChange - Server pagination change handler owned by the route URL.
 * @param props.onOpenStaff - Read-only navigation handler for staff detail.
 * @returns A server-filtered, server-paginated staff table without operational actions.
 */
export function AdminStaffListTable({
  data,
  isPending,
  isError,
  error,
  dataUpdatedAt,
  onRetry,
  pageIndex,
  pageSize,
  hasActiveFilters,
  onPaginationChange,
  onOpenStaff,
}: AdminStaffListTableProps) {
  const staff = data?.staff ?? [];
  const degradation = evaluateAdminDataDegradation(isError ? error : undefined, Boolean(data));
  const totalPages = data?.pagination.totalPages;
  const total = data?.pagination.total;

  return (
    <AdminDataTable
      ariaLabel="Platform staff directory"
      banner={
        degradation.mode === 'stale' ? (
          <AdminDataDegradedBanner
            degradation={degradation}
            dataUpdatedAt={dataUpdatedAt}
            onRetry={onRetry}
          />
        ) : undefined
      }
      caption="Platform staff directory"
      columnVisibility
      columns={adminStaffListColumns}
      data={staff}
      density="comfortable"
      emptyState={
        <StaffTableEmptyState
          error={isError ? error : undefined}
          hasActiveFilters={hasActiveFilters}
        />
      }
      isLoading={isPending && !data}
      loadingRowCount={pageSize}
      mobileLayout="cards"
      onRowClick={onOpenStaff}
      pagination={
        isError && !data
          ? false
          : {
              mode: 'server',
              pageIndex,
              pageSize,
              pageCount: totalPages ?? -1,
              rowCount: total ?? -1,
              onPaginationChange,
              pageSizeOptions: adminStaffPageSizeOptions,
            }
      }
      rowClickLabel={(member) => `Open staff detail for ${member.email}`}
      search={false}
      sorting={false}
    />
  );
}
