/** Responsive tenant orders directory table presentation. */

import type { PaginationState } from '@tanstack/react-table';
import type { TenantOrderSummary } from '@spareparts/contracts/checkout';
import { SearchX, ShieldCheck } from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';

import { evaluateAdminDataDegradation } from '../../lib/errors/degraded-data';
import { describeAdminError } from '../../lib/errors/error-view';
import { formatDateTime, formatMoney } from '../../lib/format';
import { formatStatusLabel, statusVariant } from '../../lib/status';
import type { TenantOrderListResponse } from '@spareparts/contracts/checkout';
import { createMerchantDataTableColumnHelper } from '../../lib/table/merchant-table-features';
import { MerchantDataTable } from '../data-table/merchant-data-table';
import { CopyableId } from '../page';
import { OrderFulfillmentBadge } from './order-fulfillment-badge';
import { orderShortReference } from './order-mobile-card-list';
import { MerchantDataDegradedBanner } from '../states/merchant-data-degraded-banner';

const columnHelper = createMerchantDataTableColumnHelper<TenantOrderSummary>();

export const merchantOrderListColumns = columnHelper.columns([
  columnHelper.accessor('id', {
    header: 'Order',
    cell: ({ getValue, row }) => {
      const firstLine = row.original.firstLine;
      return (
        <div className="min-w-0">
          <div className="flex items-start gap-2">
            <span
              className="line-clamp-2 min-w-0 break-words font-medium"
              title={firstLine?.productName}
            >
              {firstLine?.productName ?? `Order ${getValue().slice(-6).toUpperCase()}`}
            </span>
            {row.original.lastViewedAt === null ? (
              <span className="inline-flex flex-none items-center gap-1 text-xs font-medium text-info">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-info" />
                New
              </span>
            ) : null}
          </div>
          <div className="truncate text-xs text-muted-foreground">
            {`Order ${getValue().slice(-6).toUpperCase()}`}
            {firstLine ? ` · ${firstLine.variantName}` : ''}
          </div>
        </div>
      );
    },
    meta: {
      label: 'Order',
      mobilePriority: 'primary',
      minWidth: '12rem',
      maxWidth: '16rem',
      wrap: true,
    },
  }),
  columnHelper.accessor('status', {
    header: 'Status',
    cell: ({ getValue }) => (
      <Badge variant={statusVariant(getValue())}>{formatStatusLabel(getValue())}</Badge>
    ),
    meta: { label: 'Status', mobilePriority: 'primary', minWidth: '8rem' },
  }),
  columnHelper.accessor('createdAt', {
    header: 'Created',
    cell: ({ getValue }) => formatDateTime(getValue()),
    meta: { label: 'Created', mobilePriority: 'secondary', minWidth: '9rem' },
  }),
  columnHelper.accessor('totalAmount', {
    header: 'Total',
    cell: ({ getValue }) => (
      <span className="font-medium tabular-nums">{formatMoney(getValue(), 'ETB')}</span>
    ),
    meta: { label: 'Total', mobilePriority: 'primary', align: 'end', minWidth: '8rem' },
  }),
  columnHelper.accessor('paymentStatus', {
    header: 'Payment',
    cell: ({ getValue }) => (
      <Badge variant={statusVariant(getValue())}>{formatStatusLabel(getValue())}</Badge>
    ),
    meta: { label: 'Payment', mobilePriority: 'secondary', minWidth: '8rem' },
  }),
  columnHelper.accessor('fulfillmentStatus', {
    header: 'Fulfillment',
    cell: ({ getValue, row }) => (
      <OrderFulfillmentBadge
        orderStatus={row.original.status}
        fulfillmentStatus={getValue()}
        liveFulfillmentCount={row.original.liveFulfillmentCount}
      />
    ),
    meta: { label: 'Fulfillment', mobilePriority: 'secondary', minWidth: '9rem' },
  }),
]);

export interface MerchantOrderListTableProps {
  data?: TenantOrderListResponse;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  dataUpdatedAt: number;
  onRetry: () => void;
  pageIndex: number;
  pageSize: number;
  hasActiveFilters: boolean;
  onPaginationChange: (pagination: PaginationState) => void;
  onOpenOrder: (order: TenantOrderSummary) => void;
}

function OrdersTableEmptyState({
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
      <p className="font-medium text-foreground">No orders found</p>
      <p>
        {hasActiveFilters
          ? 'No orders match the current search and filters. Adjust or reset the filters.'
          : 'Orders appear here when customers place them in your store.'}
      </p>
    </div>
  );
}

/** Renders the tenant orders directory using the shared responsive data table. */
export function MerchantOrderListTable({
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
  onOpenOrder,
}: MerchantOrderListTableProps) {
  const degradation = evaluateAdminDataDegradation(isError ? error : undefined, Boolean(data));

  return (
    <MerchantDataTable
      ariaLabel="Store orders"
      banner={
        degradation.mode === 'stale' ? (
          <MerchantDataDegradedBanner
            degradation={degradation}
            dataUpdatedAt={dataUpdatedAt}
            onRetry={onRetry}
          />
        ) : undefined
      }
      caption="Store orders"
      columnVisibility
      columns={merchantOrderListColumns}
      data={data?.orders ?? []}
      density="compact"
      emptyState={
        <OrdersTableEmptyState
          error={isError ? error : undefined}
          hasActiveFilters={hasActiveFilters}
        />
      }
      isLoading={isPending && !data}
      loadingRowCount={pageSize}
      mobileLayout="cards"
      onRowClick={onOpenOrder}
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
      rowClickLabel={(order) =>
        `Open order ${orderShortReference(order.id)}${order.firstLine ? `, ${order.firstLine.productName}` : ''}${order.lastViewedAt === null ? ', new' : ''}`
      }
      rowClassName={(order) => (order.lastViewedAt === null ? 'bg-info/[0.06]' : undefined)}
      search={false}
      sorting={false}
    />
  );
}
