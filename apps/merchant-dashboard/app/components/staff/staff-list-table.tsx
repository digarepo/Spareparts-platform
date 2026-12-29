/**
 * Provides the read-only responsive platform-staff directory presentation.
 *
 * @remarks
 * - **Scope:** merchant-dashboard staff list presentation.
 * - **Authority:** caller-validated staff rows and server pagination/filter state.
 * - **Invariants:** no staff mutation actions exist here, sensitive credentials are never rendered, and server-filtered rows are not locally re-filtered.
 */

import * as React from 'react';
import type { PaginationState } from '@tanstack/react-table';
import { MoreHorizontal, SearchX, ShieldCheck } from 'lucide-react';

import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@spareparts/ui/components/ui/dropdown-menu';
import { MerchantButton } from '../page';
import { formatStatusLabel, statusVariant } from '../../lib/status';

import { evaluateAdminDataDegradation } from '../../lib/errors/degraded-data';
import { describeAdminError } from '../../lib/errors/error-view';
import {
  merchantStaffPageSizeOptions,
  type MerchantStaffListItem,
  type MerchantStaffListResponse,
} from '../../lib/staff';
import { createMerchantDataTableColumnHelper } from '../../lib/table/merchant-table-features';
import { MerchantDataTable } from '../data-table/merchant-data-table';
import { MerchantDataDegradedBanner } from '../states/merchant-data-degraded-banner';
import { CopyableId } from '../page';

const columnHelper = createMerchantDataTableColumnHelper<MerchantStaffListItem>();

/** Read-only staff directory columns required by the route contract. */
export const merchantStaffListColumns = columnHelper.columns([
  columnHelper.accessor('displayName', {
    header: 'Name',
    // The authorized sign-in email is the identity fallback: a staff member
    // who never added a name is still a recognizable person, never a filler.
    cell: ({ row, getValue }) =>
      getValue() ? (
        <span className="font-medium">{getValue()}</span>
      ) : (
        <span className="font-medium break-all">{row.original.email}</span>
      ),
    meta: { label: 'Name', mobilePriority: 'primary', minWidth: '12rem', maxWidth: '16rem' },
  }),
  columnHelper.accessor('email', {
    header: 'Email',
    // Once the email already carries the identity it is not repeated.
    cell: ({ row, getValue }) =>
      row.original.displayName ? (
        <span className="font-medium break-all">{getValue()}</span>
      ) : null,
    meta: { label: 'Email', mobilePriority: 'primary', minWidth: '13rem', maxWidth: '18rem' },
  }),
  columnHelper.accessor('id', {
    header: 'Account ID',
    cell: ({ getValue }) => (
      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all">
        {getValue()}
      </code>
    ),
    meta: { label: 'Account ID', mobilePriority: 'secondary', minWidth: '10rem', maxWidth: '13rem' },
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
    meta: { label: 'Roles', mobilePriority: 'secondary', minWidth: '11rem', maxWidth: '15rem' },
  }),
  columnHelper.accessor('status', {
    header: 'Status',
    cell: ({ getValue }) => (
      <Badge variant={statusVariant(getValue())}>{formatStatusLabel(getValue())}</Badge>
    ),
    meta: { label: 'Status', mobilePriority: 'secondary', minWidth: '6.5rem' },
  }),
  columnHelper.accessor('lastLoginAt', {
    header: 'Last login',
    cell: ({ getValue }) => <ActivityTimestamp value={getValue()} />,
    meta: { label: 'Last login', mobilePriority: 'secondary', minWidth: '8rem' },
  }),
]);

/** Row-level governance actions offered in the staff directory. */
export type MerchantStaffRowAction =
  | { kind: 'assign-role' }
  | { kind: 'revoke-role'; roleCode: string; roleName: string }
  | { kind: 'disable' }
  | { kind: 'reactivate' };

/** Properties for the read-only platform-staff directory table. */
export interface MerchantStaffListTableProps {
  /** Validated response for the current server-side filter/page state. */
  data?: MerchantStaffListResponse;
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
  onOpenStaff?: (staff: MerchantStaffListItem) => void;
  /** Governance action handler; when present, an actions column is rendered. */
  onAction?: (action: MerchantStaffRowAction, staff: MerchantStaffListItem) => void;
  /** Whether the current user may perform staff governance actions. */
  canAct?: boolean;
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
          <p className="text-xs">
            Reference: <CopyableId value={view.correlationId} label="correlation ID" />
          </p>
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
          ? 'No store staff match the current search and filters. Adjust or reset the filters.'
          : 'No store staff accounts are currently available from the staff directory.'}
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
export function MerchantStaffListTable({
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
  onAction,
  canAct,
}: MerchantStaffListTableProps) {
  const staff = data?.staff ?? [];
  const columns = React.useMemo(() => {
    if (!onAction || !canAct) return merchantStaffListColumns;
    const actionsColumn = columnHelper.display({
      id: 'actions',
      header: '',
      cell: ({ row }) => {
        const member = row.original;
        const isDisabled = member.status === 'suspended';
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <MerchantButton
                aria-label={`Actions for ${member.email}`}
                size="icon"
                type="button"
                variant="ghost"
                onClick={(event) => event.stopPropagation()}
              >
                <MoreHorizontal aria-hidden="true" className="size-4" />
              </MerchantButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">
                {member.email}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={(event) => {
                  event.stopPropagation();
                  onAction({ kind: 'assign-role' }, member);
                }}
              >
                Assign role
              </DropdownMenuItem>
              {member.roles.map((role) => (
                <DropdownMenuItem
                  key={role.code}
                  onClick={(event) => {
                    event.stopPropagation();
                    onAction(
                      { kind: 'revoke-role', roleCode: role.code, roleName: role.name },
                      member,
                    );
                  }}
                >
                  Revoke {role.name}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              {isDisabled ? (
                <DropdownMenuItem
                  onClick={(event) => {
                    event.stopPropagation();
                    onAction({ kind: 'reactivate' }, member);
                  }}
                >
                  Reactivate account
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onClick={(event) => {
                    event.stopPropagation();
                    onAction({ kind: 'disable' }, member);
                  }}
                >
                  Disable account
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
      meta: { label: 'Actions', mobilePriority: 'secondary', minWidth: '3rem' },
    });
    return [...merchantStaffListColumns, actionsColumn];
  }, [onAction, canAct]);
  const degradation = evaluateAdminDataDegradation(isError ? error : undefined, Boolean(data));
  const totalPages = data?.pagination.totalPages;
  const total = data?.pagination.total;

  return (
    <MerchantDataTable
      ariaLabel="Platform staff directory"
      banner={
        degradation.mode === 'stale' ? (
          <MerchantDataDegradedBanner
            degradation={degradation}
            dataUpdatedAt={dataUpdatedAt}
            onRetry={onRetry}
          />
        ) : undefined
      }
      caption="Platform staff directory"
      columnVisibility
      columns={columns}
      data={staff}
      density="compact"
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
              pageSizeOptions: merchantStaffPageSizeOptions,
            }
      }
      rowClickLabel={(member) => `Open staff detail for ${member.email}`}
      search={false}
      sorting={false}
    />
  );
}
