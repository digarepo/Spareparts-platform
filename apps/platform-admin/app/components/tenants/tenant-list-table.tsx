/**
 * Provides the read-only responsive tenant-directory table presentation.
 *
 * @remarks
 * - **Scope:** platform-admin tenant list presentation.
 * - **Authority:** caller-validated tenant rows and server pagination/filter state.
 * - **Invariants:** tenant operational actions are absent, rows navigate read-only detail views, unavailable data is explicit, and server-filtered rows are not locally re-filtered.
 */

import type { PaginationState } from '@tanstack/react-table';
import { Building2, SearchX } from 'lucide-react';

import { Badge } from '@spareparts/ui';

import { evaluateAdminDataDegradation } from '../../lib/errors/degraded-data';
import { describeAdminError } from '../../lib/errors/error-view';
import { formatAuditTimestamp, toAuditIsoTimestamp } from '../../lib/audit';
import { createAdminDataTableColumnHelper } from '../../lib/table/admin-table-features';
import {
  adminTenantPageSizeOptions,
  type AdminTenantListItem,
  type AdminTenantListResponse,
} from '../../lib/tenants';
import { AdminDataTable } from '../data-table/admin-data-table';
import { AdminDataDegradedBanner } from '../states/admin-data-degraded-banner';

const columnHelper = createAdminDataTableColumnHelper<AdminTenantListItem>();

function formatStatusLabel(status: string) {
  const normalized = status.trim().replace(/[-_]+/g, ' ');
  return normalized ? normalized.replace(/\b\w/g, (letter) => letter.toUpperCase()) : 'Unknown';
}

function statusVariant(status: string): 'secondary' | 'destructive' | 'outline' {
  const normalized = status.trim().toLowerCase();
  if (normalized === 'active') return 'secondary';
  if (normalized === 'suspended') return 'destructive';
  return 'outline';
}

/** Read-only tenant directory columns required by the route contract. */
export const adminTenantListColumns = columnHelper.columns([
  columnHelper.accessor('name', {
    header: 'Tenant name',
    cell: ({ getValue }) => <span className="font-medium">{getValue()}</span>,
    meta: { label: 'Tenant name', mobilePriority: 'primary', minWidth: '13rem' },
  }),
  columnHelper.accessor('id', {
    header: 'Tenant ID',
    cell: ({ getValue }) => (
      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all">
        {getValue()}
      </code>
    ),
    meta: { label: 'Tenant ID', mobilePriority: 'secondary', minWidth: '12rem' },
  }),
  columnHelper.accessor('status', {
    header: 'Status',
    cell: ({ getValue }) => (
      <Badge variant={statusVariant(getValue())}>{formatStatusLabel(getValue())}</Badge>
    ),
    meta: { label: 'Status', mobilePriority: 'secondary', minWidth: '8rem' },
  }),
  columnHelper.accessor('createdAt', {
    header: 'Created at',
    cell: ({ getValue }) => {
      const value = getValue();
      const iso = toAuditIsoTimestamp(value);
      const label = formatAuditTimestamp(value);
      return iso && label ? (
        <time dateTime={iso}>{label}</time>
      ) : (
        <span className="text-muted-foreground">Not available</span>
      );
    },
    meta: { label: 'Created at', mobilePriority: 'secondary', minWidth: '13rem' },
  }),
]);

/** Properties for the read-only tenant-directory table. */
export interface AdminTenantListTableProps {
  /** Validated response for the current server-side filter/page state. */
  data?: AdminTenantListResponse;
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
  /** Read-only navigation handler for tenant detail. */
  onOpenTenant: (tenant: AdminTenantListItem) => void;
}

function TenantTableEmptyState({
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
        <Building2 aria-hidden="true" className="mx-auto mb-2 size-4 text-muted-foreground" />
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
      <p className="font-medium text-foreground">No tenants found</p>
      <p>
        {hasActiveFilters
          ? 'No tenants match the current search and filters. Adjust or reset the filters.'
          : 'No tenant records are currently available from the platform directory.'}
      </p>
    </div>
  );
}

/**
 * Renders the read-only tenant directory using the shared responsive admin data table.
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
 * @param props.onOpenTenant - Read-only navigation handler for tenant detail.
 * @returns A server-filtered, server-paginated tenant table without operational actions.
 */
export function AdminTenantListTable({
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
  onOpenTenant,
}: AdminTenantListTableProps) {
  const tenants = data?.tenants ?? [];
  const degradation = evaluateAdminDataDegradation(isError ? error : undefined, Boolean(data));
  const totalPages = data?.pagination.totalPages;
  const total = data?.pagination.total;

  return (
    <AdminDataTable
      ariaLabel="Platform tenant directory"
      banner={
        degradation.mode === 'stale' ? (
          <AdminDataDegradedBanner
            degradation={degradation}
            dataUpdatedAt={dataUpdatedAt}
            onRetry={onRetry}
          />
        ) : undefined
      }
      caption="Platform tenant directory"
      columnVisibility
      columns={adminTenantListColumns}
      data={tenants}
      density="comfortable"
      emptyState={
        <TenantTableEmptyState
          error={isError ? error : undefined}
          hasActiveFilters={hasActiveFilters}
        />
      }
      isLoading={isPending && !data}
      loadingRowCount={pageSize}
      mobileLayout="cards"
      onRowClick={onOpenTenant}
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
              pageSizeOptions: adminTenantPageSizeOptions,
            }
      }
      rowClickLabel={(tenant) => `Open tenant detail for ${tenant.name}`}
      search={false}
      sorting={false}
    />
  );
}
