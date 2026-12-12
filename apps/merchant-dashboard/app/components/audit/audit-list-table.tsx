/** Responsive tenant audit feed table presentation. */

import type { PaginationState } from '@tanstack/react-table';
import type { TenantAuditEvent, TenantAuditListResponse } from '@spareparts/contracts/tenant';
import { SearchX, ShieldCheck } from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';

import { evaluateAdminDataDegradation } from '../../lib/errors/degraded-data';
import { describeAdminError } from '../../lib/errors/error-view';
import { formatDateTime } from '../../lib/format';
import { formatStatusLabel } from '../../lib/status';
import { createMerchantDataTableColumnHelper } from '../../lib/table/merchant-table-features';
import { MerchantDataTable } from '../data-table/merchant-data-table';
import { CopyableId } from '../page';
import { MerchantDataDegradedBanner } from '../states/merchant-data-degraded-banner';

const columnHelper = createMerchantDataTableColumnHelper<TenantAuditEvent>();

function outcomeVariant(outcome: string): 'success' | 'destructive' {
  return outcome === 'success' ? 'success' : 'destructive';
}

export const merchantAuditListColumns = columnHelper.columns([
  columnHelper.accessor('createdAt', {
    header: 'Time',
    cell: ({ getValue }) => formatDateTime(getValue()),
    meta: { label: 'Time', mobilePriority: 'primary', minWidth: '12rem' },
  }),
  columnHelper.accessor('source', {
    header: 'Domain',
    cell: ({ getValue }) => <Badge variant="neutral">{formatStatusLabel(getValue())}</Badge>,
    meta: { label: 'Domain', mobilePriority: 'primary', minWidth: '7rem' },
  }),
  columnHelper.accessor('action', {
    header: 'Action',
    cell: ({ getValue }) => <span className="font-mono text-xs">{getValue()}</span>,
    meta: { label: 'Action', mobilePriority: 'primary', minWidth: '12rem' },
  }),
  columnHelper.accessor('outcome', {
    header: 'Outcome',
    cell: ({ getValue }) => (
      <Badge variant={outcomeVariant(getValue())}>{formatStatusLabel(getValue())}</Badge>
    ),
    meta: { label: 'Outcome', mobilePriority: 'primary', minWidth: '7rem' },
  }),
  columnHelper.accessor('actorAccountId', {
    header: 'Actor',
    cell: ({ getValue }) => {
      const actor = getValue();
      return actor ? <CopyableId value={actor} label="Actor account ID" /> : 'System';
    },
    meta: { label: 'Actor', mobilePriority: 'secondary', minWidth: '12rem' },
  }),
  columnHelper.accessor('entityId', {
    header: 'Target',
    cell: ({ row, getValue }) => {
      const id = getValue();
      if (!id) return 'Not available';
      return <CopyableId value={id} label={`${row.original.entityType} ID`} />;
    },
    meta: { label: 'Target', mobilePriority: 'secondary', minWidth: '12rem' },
  }),
  columnHelper.accessor('correlationId', {
    header: 'Correlation',
    cell: ({ getValue }) => {
      const id = getValue();
      return id ? <CopyableId value={id} label="correlation ID" /> : 'Not recorded';
    },
    meta: { label: 'Correlation', mobilePriority: 'secondary', minWidth: '12rem' },
  }),
]);

export interface MerchantAuditListTableProps {
  data?: TenantAuditListResponse;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  dataUpdatedAt: number;
  onRetry: () => void;
  pageIndex: number;
  pageSize: number;
  hasActiveFilters: boolean;
  onPaginationChange: (pagination: PaginationState) => void;
  onOpenEvent: (event: TenantAuditEvent) => void;
}

function AuditTableEmptyState({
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
      <p className="font-medium text-foreground">No audit events found</p>
      <p>
        {hasActiveFilters
          ? 'No audit events match the current filters. Adjust or reset the filters.'
          : 'Auditable actions in your store appear here as they are recorded.'}
      </p>
    </div>
  );
}

/** Renders the tenant audit feed using the shared responsive data table. */
export function MerchantAuditListTable({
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
  onOpenEvent,
}: MerchantAuditListTableProps) {
  const degradation = evaluateAdminDataDegradation(isError ? error : undefined, Boolean(data));

  return (
    <MerchantDataTable
      ariaLabel="Audit events"
      banner={
        degradation.mode === 'stale' ? (
          <MerchantDataDegradedBanner
            degradation={degradation}
            dataUpdatedAt={dataUpdatedAt}
            onRetry={onRetry}
          />
        ) : undefined
      }
      caption="Audit events"
      columnVisibility
      columns={merchantAuditListColumns}
      data={data?.events ?? []}
      density="comfortable"
      emptyState={
        <AuditTableEmptyState
          error={isError ? error : undefined}
          hasActiveFilters={hasActiveFilters}
        />
      }
      isLoading={isPending && !data}
      loadingRowCount={pageSize}
      mobileLayout="cards"
      onRowClick={onOpenEvent}
      pagination={
        isError && !data
          ? false
          : {
              mode: 'server',
              pageIndex,
              pageSize,
              pageCount: data?.pagination.totalPages ?? -1,
              rowCount: data?.pagination.total ?? -1,
              onPaginationChange,
              pageSizeOptions: [10, 20, 50],
            }
      }
      rowClickLabel={(event) => `Open audit detail for ${event.action}`}
      search={false}
      sorting={false}
    />
  );
}
