/** Responsive tenant inventory table presentation. */

import type { PaginationState } from '@tanstack/react-table';
import { SearchX, ShieldCheck } from 'lucide-react';

import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';

import { evaluateAdminDataDegradation } from '../../lib/errors/degraded-data';
import { describeAdminError } from '../../lib/errors/error-view';
import type { MerchantInventoryItem, MerchantInventoryListResponse } from '../../lib/inventory';
import { createMerchantDataTableColumnHelper } from '../../lib/table/merchant-table-features';
import { MerchantDataTable } from '../data-table/merchant-data-table';
import { createMerchantDataTableRowActionsColumn } from '../data-table/merchant-data-table-row-actions';
import { CopyableId } from '../page';
import { MerchantDataDegradedBanner } from '../states/merchant-data-degraded-banner';

const columnHelper = createMerchantDataTableColumnHelper<MerchantInventoryItem>();

function quantity(value: number) {
  return <span className="tabular-nums">{value.toLocaleString()}</span>;
}

function statusLabel(item: MerchantInventoryItem) {
  if (!item.status.isActive) return 'Inactive';
  if (!item.status.isSellable) return 'Not sellable';
  const threshold = item.status.lowStockThreshold;
  if (threshold !== null && item.quantities.available <= threshold) return 'Low stock';
  return 'Tracked';
}

function statusBadgeVariant(label: string) {
  if (label === 'Low stock') return 'warning' as const;
  if (label === 'Tracked') return 'success' as const;
  return 'neutral' as const;
}

export const merchantInventoryListColumns = columnHelper.columns([
  columnHelper.accessor('productName', {
    header: 'Product',
    cell: ({ getValue, row }) => (
      <div className="min-w-0">
        <div className="line-clamp-2 break-words font-medium" title={getValue()}>
          {getValue()}
        </div>
        <div className="truncate text-xs text-muted-foreground" title={row.original.variantName}>
          {row.original.variantName}
        </div>
      </div>
    ),
    meta: {
      label: 'Product',
      mobilePriority: 'primary',
      minWidth: '10rem',
      maxWidth: '14rem',
      wrap: true,
    },
  }),
  columnHelper.accessor('sku', {
    header: 'SKU',
    cell: ({ getValue }) => (
      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{getValue()}</code>
    ),
    meta: { label: 'SKU', mobilePriority: 'primary', minWidth: '6rem' },
  }),
  columnHelper.accessor((row) => row.quantities.onHand, {
    id: 'onHand',
    header: 'On hand',
    cell: ({ getValue }) => quantity(getValue()),
    meta: { label: 'On hand', mobilePriority: 'secondary', align: 'end', minWidth: '5.5rem' },
  }),
  columnHelper.accessor((row) => row.quantities.reserved, {
    id: 'reserved',
    header: 'Reserved',
    cell: ({ getValue }) => quantity(getValue()),
    meta: { label: 'Reserved', mobilePriority: 'secondary', align: 'end', minWidth: '5rem' },
  }),
  columnHelper.accessor((row) => row.quantities.allocated, {
    id: 'allocated',
    header: 'Allocated',
    cell: ({ getValue }) => quantity(getValue()),
    meta: { label: 'Allocated', mobilePriority: 'secondary', align: 'end', minWidth: '5rem' },
  }),
  columnHelper.accessor((row) => row.quantities.available, {
    id: 'available',
    header: 'Available',
    cell: ({ getValue }) => (
      <span className="font-medium tabular-nums">{getValue().toLocaleString()}</span>
    ),
    meta: { label: 'Available', mobilePriority: 'primary', align: 'end', minWidth: '5.5rem' },
  }),
  columnHelper.display({
    id: 'physicalVerification',
    header: 'Physical count',
    cell: ({ row }) => {
      const verification = row.original.physicalVerification;
      if (!verification.lastVerifiedAt) {
        return <span className="text-xs text-muted-foreground">Never counted</span>;
      }
      return (
        <div className="space-y-1">
          <ActivityTimestamp value={verification.lastVerifiedAt} />
          <div className="text-xs text-muted-foreground">
            {`Counted ${verification.lastCountedQuantity?.toLocaleString() ?? '0'}`}
          </div>
          <div className="flex flex-wrap gap-1">
            {verification.lastDiscrepancy !== null && verification.lastDiscrepancy !== 0 ? (
              <Badge variant="warning">{`Discrepancy ${verification.lastDiscrepancy.toLocaleString()}`}</Badge>
            ) : null}
            {verification.lastCommittedShortfall ? (
              <Badge variant="destructive">{`Shortfall ${verification.lastCommittedShortfall.toLocaleString()}`}</Badge>
            ) : null}
          </div>
        </div>
      );
    },
    meta: { label: 'Physical count', mobilePriority: 'secondary', minWidth: '8rem', maxWidth: '10.5rem' },
  }),
  columnHelper.display({
    id: 'stockStatus',
    header: 'Status',
    cell: ({ row }) => {
      const label = statusLabel(row.original);
      return <Badge variant={statusBadgeVariant(label)}>{label}</Badge>;
    },
    meta: { label: 'Status', mobilePriority: 'secondary', minWidth: '6rem' },
  }),
]);

export interface MerchantInventoryListTableProps {
  data?: MerchantInventoryListResponse;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  dataUpdatedAt: number;
  onRetry: () => void;
  pageIndex: number;
  pageSize: number;
  hasActiveFilters: boolean;
  onPaginationChange: (pagination: PaginationState) => void;
  onAdjust: (item: MerchantInventoryItem) => void;
  onRecordCount: (item: MerchantInventoryItem) => void;
  onOpenSaleHistory: (item: MerchantInventoryItem) => void;
  onRecordSale: (item: MerchantInventoryItem) => void;
  onSetSellability: (item: MerchantInventoryItem) => void;
  canMutateInventory: boolean;
}

function InventoryTableEmptyState({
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
      <p className="font-medium text-foreground">No inventory found</p>
      <p>
        {hasActiveFilters
          ? 'No inventory rows match the current search. Adjust or reset the search.'
          : 'Inventory rows appear here when stock is initialized for a catalog variant.'}
      </p>
    </div>
  );
}

/** Renders the tenant inventory directory with permission-aware row actions. */
export function MerchantInventoryListTable({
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
  onAdjust,
  onRecordCount,
  onRecordSale,
  onOpenSaleHistory,
  onSetSellability,
  canMutateInventory,
}: MerchantInventoryListTableProps) {
  const degradation = evaluateAdminDataDegradation(isError ? error : undefined, Boolean(data));
  const actionColumn = createMerchantDataTableRowActionsColumn<MerchantInventoryItem>({
    actions: [
      {
        id: 'record-in-store-sale',
        label: 'Record in-store sale',
        hidden: !canMutateInventory,
        onSelect: onRecordSale,
      },
      {
        id: 'sale-history',
        label: 'Sale history',
        onSelect: onOpenSaleHistory,
      },
      {
        id: 'record-stock-count',
        label: 'Record stock count',
        hidden: !canMutateInventory,
        onSelect: onRecordCount,
      },
      {
        id: 'adjust-stock',
        label: 'Adjust stock',
        hidden: !canMutateInventory,
        onSelect: onAdjust,
      },
      {
        id: 'make-sellable',
        label: 'Make sellable',
        hidden: !canMutateInventory || ((item) => item.status.isSellable),
        onSelect: onSetSellability,
      },
      {
        id: 'make-not-sellable',
        label: 'Make not sellable',
        hidden: !canMutateInventory || ((item) => !item.status.isSellable),
        onSelect: onSetSellability,
      },
    ],
    triggerLabel: 'Open inventory actions',
  });
  const columns = canMutateInventory
    ? [...merchantInventoryListColumns, actionColumn]
    : merchantInventoryListColumns;

  return (
    <MerchantDataTable
      ariaLabel="Store inventory"
      banner={
        degradation.mode === 'stale' ? (
          <MerchantDataDegradedBanner
            degradation={degradation}
            dataUpdatedAt={dataUpdatedAt}
            onRetry={onRetry}
          />
        ) : undefined
      }
      caption="Store inventory"
      columnVisibility
      columns={columns}
      data={data?.items ?? []}
      density="compact"
      emptyState={
        <InventoryTableEmptyState
          error={isError ? error : undefined}
          hasActiveFilters={hasActiveFilters}
        />
      }
      isLoading={isPending && !data}
      loadingRowCount={pageSize}
      mobileLayout="cards"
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
      search={false}
      sorting={false}
    />
  );
}
