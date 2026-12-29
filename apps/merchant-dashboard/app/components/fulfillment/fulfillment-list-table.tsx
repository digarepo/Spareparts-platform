/** Responsive tenant fulfillment directory table presentation. */

import type { PaginationState } from '@tanstack/react-table';
import type {
  TenantFulfillmentListItem,
  TenantFulfillmentListResponse,
} from '@spareparts/contracts/fulfillment-delivery';
import { SearchX, ShieldCheck } from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';

import { evaluateAdminDataDegradation } from '../../lib/errors/degraded-data';
import { describeAdminError } from '../../lib/errors/error-view';
import { formatDateTime } from '../../lib/format';
import { formatStatusLabel, statusVariant } from '../../lib/status';
import { createMerchantDataTableColumnHelper } from '../../lib/table/merchant-table-features';
import { MerchantDataTable } from '../data-table/merchant-data-table';
import { CopyableId } from '../page';
import { MerchantDataDegradedBanner } from '../states/merchant-data-degraded-banner';

const columnHelper = createMerchantDataTableColumnHelper<TenantFulfillmentListItem>();

export const merchantFulfillmentListColumns = columnHelper.columns([
  columnHelper.accessor('id', {
    header: 'Fulfillment',
    cell: ({ getValue, row }) => {
      const firstLine = row.original.firstLine;
      const orderRef = row.original.orderId.slice(-6).toUpperCase();
      return (
        <div className="min-w-0">
          <div className="line-clamp-2 break-words font-medium" title={firstLine?.productName}>
            {firstLine?.productName ?? `Order ${orderRef}`}
          </div>
          <div className="truncate text-xs text-muted-foreground">
            {`Order ${orderRef} · Job ${getValue().slice(-6).toUpperCase()}`}
            {firstLine ? ` · ${firstLine.variantName}` : ''}
          </div>
        </div>
      );
    },
    meta: {
      label: 'Fulfillment',
      mobilePriority: 'primary',
      minWidth: '13rem',
      maxWidth: '18rem',
      wrap: true,
    },
  }),
  columnHelper.accessor('method', {
    header: 'Method',
    cell: ({ getValue }) => formatStatusLabel(getValue()),
    meta: { label: 'Method', mobilePriority: 'secondary', minWidth: '8rem' },
  }),
  columnHelper.accessor('status', {
    header: 'Status',
    cell: ({ getValue }) => (
      <Badge variant={statusVariant(getValue())}>{formatStatusLabel(getValue())}</Badge>
    ),
    meta: { label: 'Status', mobilePriority: 'primary', minWidth: '8rem' },
  }),
  columnHelper.accessor('itemCount', {
    header: 'Items',
    cell: ({ getValue }) => <span className="tabular-nums">{getValue()}</span>,
    meta: { label: 'Items', mobilePriority: 'secondary', align: 'end', minWidth: '5rem' },
  }),
  columnHelper.accessor('createdAt', {
    header: 'Created',
    cell: ({ getValue }) => formatDateTime(getValue()),
    meta: { label: 'Created', mobilePriority: 'secondary', minWidth: '9rem' },
  }),
]);

export interface MerchantFulfillmentListTableProps {
  data?: TenantFulfillmentListResponse;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  dataUpdatedAt: number;
  onRetry: () => void;
  pageIndex: number;
  pageSize: number;
  hasActiveFilters: boolean;
  onPaginationChange: (pagination: PaginationState) => void;
  onOpenFulfillment: (fulfillment: TenantFulfillmentListItem) => void;
}

function FulfillmentTableEmptyState({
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
      <p className="font-medium text-foreground">No fulfillments found</p>
      <p>
        {hasActiveFilters
          ? 'No fulfillments match the current search and filters. Adjust or reset the filters.'
          : 'Fulfillments appear here when orders are prepared for delivery or pickup.'}
      </p>
    </div>
  );
}

/** Renders the tenant fulfillment directory using the shared responsive data table. */
export function MerchantFulfillmentListTable({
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
  onOpenFulfillment,
}: MerchantFulfillmentListTableProps) {
  const degradation = evaluateAdminDataDegradation(isError ? error : undefined, Boolean(data));

  return (
    <MerchantDataTable
      ariaLabel="Store fulfillments"
      banner={
        degradation.mode === 'stale' ? (
          <MerchantDataDegradedBanner
            degradation={degradation}
            dataUpdatedAt={dataUpdatedAt}
            onRetry={onRetry}
          />
        ) : undefined
      }
      caption="Store fulfillments"
      columnVisibility
      columns={merchantFulfillmentListColumns}
      data={data?.fulfillments ?? []}
      density="compact"
      emptyState={
        <FulfillmentTableEmptyState
          error={isError ? error : undefined}
          hasActiveFilters={hasActiveFilters}
        />
      }
      isLoading={isPending && !data}
      loadingRowCount={pageSize}
      mobileLayout="cards"
      onRowClick={onOpenFulfillment}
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
      rowClickLabel={(fulfillment) => `Open fulfillment detail for fulfillment ${fulfillment.id}`}
      search={false}
      sorting={false}
    />
  );
}
