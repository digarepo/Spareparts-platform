/**
 * Responsive tenant products directory presentation.
 *
 * @remarks
 * - **Scope:** merchant-dashboard products list presentation.
 * - **Authority:** caller-validated rows and server pagination/filter state.
 * - **Invariants:** server-filtered rows are never locally re-filtered.
 */

import { SearchX, ShieldCheck } from 'lucide-react';
import type { PaginationState } from '@tanstack/react-table';

import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';

import { evaluateAdminDataDegradation } from '../../lib/errors/degraded-data';
import { describeAdminError } from '../../lib/errors/error-view';
import type { MerchantProductListItem, MerchantProductListResponse } from '../../lib/catalog';
import { formatMoney } from '../../lib/format';
import { statusVariant } from '../../lib/status';
import { createMerchantDataTableColumnHelper } from '../../lib/table/merchant-table-features';
import { MerchantDataTable } from '../data-table/merchant-data-table';
import { CopyableId } from '../page';
import { MerchantDataDegradedBanner } from '../states/merchant-data-degraded-banner';

const columnHelper = createMerchantDataTableColumnHelper<MerchantProductListItem>();

function formatStatusLabel(status: string) {
  return status.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatProductPrice(price: number | null) {
  if (price === null) return <span className="text-muted-foreground">Not priced</span>;
  return (
    <span className="tabular-nums">{formatMoney(price.toFixed(2), 'ETB') ?? price.toFixed(2)}</span>
  );
}

/** Products list columns required by the route contract. */
export const merchantProductListColumns = columnHelper.columns([
  columnHelper.accessor('name', {
    header: 'Name',
    cell: ({ getValue, row }) => (
      <div className="min-w-0">
        <span className="font-medium">{getValue()}</span>
        {row.original.variantCount > 1 ? (
          <span className="ml-2 text-xs text-muted-foreground">
            {row.original.variantCount} variants
          </span>
        ) : null}
      </div>
    ),
    meta: { label: 'Name', mobilePriority: 'primary', minWidth: '14rem', maxWidth: '20rem' },
  }),
  columnHelper.accessor('sku', {
    header: 'SKU',
    cell: ({ getValue }) =>
      getValue() ? (
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{getValue()}</code>
      ) : (
        <span className="text-muted-foreground">No variants</span>
      ),
    meta: { label: 'SKU', mobilePriority: 'primary', minWidth: '10rem' },
  }),
  columnHelper.accessor('status', {
    header: 'Status',
    cell: ({ getValue }) => (
      <Badge variant={statusVariant(getValue())}>{formatStatusLabel(getValue())}</Badge>
    ),
    meta: { label: 'Status', mobilePriority: 'secondary', minWidth: '8rem' },
  }),
  columnHelper.accessor('price', {
    header: 'Price',
    cell: ({ getValue }) => formatProductPrice(getValue()),
    meta: { label: 'Price', mobilePriority: 'secondary', minWidth: '9rem' },
  }),
  columnHelper.accessor('updatedAt', {
    header: 'Updated',
    cell: ({ getValue }) => <ActivityTimestamp value={getValue()} />,
    meta: { label: 'Updated', mobilePriority: 'secondary', minWidth: '12rem' },
  }),
]);

export interface MerchantProductListTableProps {
  data?: MerchantProductListResponse;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  dataUpdatedAt: number;
  onRetry: () => void;
  pageIndex: number;
  pageSize: number;
  hasActiveFilters: boolean;
  onPaginationChange: (pagination: PaginationState) => void;
  onOpenProduct?: (product: MerchantProductListItem) => void;
}

function ProductsTableEmptyState({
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
      <p className="font-medium text-foreground">No products found</p>
      <p>
        {hasActiveFilters
          ? 'No products match the current search and filters. Adjust or reset the filters.'
          : 'Your catalog is empty. Products appear here as they are added to your store.'}
      </p>
    </div>
  );
}

/**
 * Renders the tenant products directory using the shared responsive data table.
 */
export function MerchantProductListTable({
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
  onOpenProduct,
}: MerchantProductListTableProps) {
  const products = data?.items ?? [];
  const degradation = evaluateAdminDataDegradation(isError ? error : undefined, Boolean(data));

  return (
    <MerchantDataTable
      ariaLabel="Store products directory"
      banner={
        degradation.mode === 'stale' ? (
          <MerchantDataDegradedBanner
            degradation={degradation}
            dataUpdatedAt={dataUpdatedAt}
            onRetry={onRetry}
          />
        ) : undefined
      }
      caption="Store products directory"
      columnVisibility
      columns={merchantProductListColumns}
      data={products}
      density="comfortable"
      emptyState={
        <ProductsTableEmptyState
          error={isError ? error : undefined}
          hasActiveFilters={hasActiveFilters}
        />
      }
      isLoading={isPending && !data}
      loadingRowCount={pageSize}
      mobileLayout="cards"
      onRowClick={onOpenProduct}
      pagination={
        isError && !data
          ? false
          : {
              mode: 'server',
              pageIndex,
              pageSize,
              pageCount: data?.totalPages ?? -1,
              rowCount: data?.totalItems ?? -1,
              onPaginationChange,
              pageSizeOptions: [10, 20, 50],
            }
      }
      rowClickLabel={(product) => `Open product detail for ${product.name}`}
      search={false}
      sorting={false}
    />
  );
}
