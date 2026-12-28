/** Responsive tenant payment outcomes table presentation. */

import type { PaginationState } from '@tanstack/react-table';
import type {
  TenantPaymentListItem,
  TenantPaymentListResponse,
} from '@spareparts/contracts/payments';
import { SearchX, ShieldCheck } from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';

import { evaluateAdminDataDegradation } from '../../lib/errors/degraded-data';
import { describeAdminError } from '../../lib/errors/error-view';
import { formatDateTime, formatMoney } from '../../lib/format';
import { formatStatusLabel, statusVariant } from '../../lib/status';
import { createMerchantDataTableColumnHelper } from '../../lib/table/merchant-table-features';
import { MerchantDataTable } from '../data-table/merchant-data-table';
import { CopyableId } from '../page';
import { MerchantDataDegradedBanner } from '../states/merchant-data-degraded-banner';

const columnHelper = createMerchantDataTableColumnHelper<TenantPaymentListItem>();

export const merchantPaymentListColumns = columnHelper.columns([
  columnHelper.accessor('id', {
    header: 'Payment',
    cell: ({ getValue, row }) => (
      <div className="min-w-0">
        <div className="truncate font-medium">
          {`Order ${row.original.orderId.slice(-6).toUpperCase()}`}
        </div>
        <div className="truncate text-xs text-muted-foreground">
          {`Payment ${getValue().slice(-6).toUpperCase()}`}
        </div>
      </div>
    ),
    meta: { label: 'Payment', mobilePriority: 'primary', minWidth: '10rem', maxWidth: '13rem' },
  }),
  columnHelper.accessor('status', {
    header: 'Status',
    cell: ({ getValue }) => (
      <Badge variant={statusVariant(getValue())}>{formatStatusLabel(getValue())}</Badge>
    ),
    meta: { label: 'Status', mobilePriority: 'primary', minWidth: '8rem' },
  }),
  columnHelper.accessor('method', {
    header: 'Method',
    cell: ({ getValue }) => (getValue() ? formatStatusLabel(getValue() ?? '') : 'Not recorded'),
    meta: { label: 'Method', mobilePriority: 'secondary', minWidth: '8rem' },
  }),
  columnHelper.accessor('amount', {
    header: 'Amount',
    cell: ({ getValue }) => {
      const amount = getValue();
      return (
        <span className="tabular-nums">
          {formatMoney((amount.amountMinor / 100).toFixed(2), amount.currency)}
        </span>
      );
    },
    meta: { label: 'Amount', mobilePriority: 'primary', align: 'end', minWidth: '9rem' },
  }),
  columnHelper.accessor('latestFailureReason', {
    header: 'Failure reason',
    // Failure evidence only exists on failed payments; rendering a filler
    // row on successful payments implies a defect that never happened.
    cell: ({ getValue }) => getValue() ?? '',
    meta: { label: 'Failure reason', mobilePriority: 'secondary', minWidth: '9rem', maxWidth: '14rem' },
  }),
  columnHelper.accessor('createdAt', {
    header: 'Created',
    cell: ({ getValue }) => formatDateTime(getValue()),
    meta: { label: 'Created', mobilePriority: 'secondary', minWidth: '9rem' },
  }),
]);

export interface MerchantPaymentListTableProps {
  data?: TenantPaymentListResponse;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  dataUpdatedAt: number;
  onRetry: () => void;
  pageIndex: number;
  pageSize: number;
  hasActiveFilters: boolean;
  onPaginationChange: (pagination: PaginationState) => void;
  onOpenPayment: (payment: TenantPaymentListItem) => void;
}

function PaymentTableEmptyState({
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
      <p className="font-medium text-foreground">No payments found</p>
      <p>
        {hasActiveFilters
          ? 'No payments match the current search and filters. Adjust or reset the filters.'
          : 'Payment outcomes appear here when customers pay for orders.'}
      </p>
    </div>
  );
}

/** Renders tenant payment outcomes using the shared responsive data table. */
export function MerchantPaymentListTable({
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
  onOpenPayment,
}: MerchantPaymentListTableProps) {
  const degradation = evaluateAdminDataDegradation(isError ? error : undefined, Boolean(data));

  return (
    <MerchantDataTable
      ariaLabel="Payment outcomes"
      banner={
        degradation.mode === 'stale' ? (
          <MerchantDataDegradedBanner
            degradation={degradation}
            dataUpdatedAt={dataUpdatedAt}
            onRetry={onRetry}
          />
        ) : undefined
      }
      caption="Payment outcomes"
      columnVisibility
      columns={merchantPaymentListColumns}
      data={data?.payments ?? []}
      density="compact"
      emptyState={
        <PaymentTableEmptyState
          error={isError ? error : undefined}
          hasActiveFilters={hasActiveFilters}
        />
      }
      isLoading={isPending && !data}
      loadingRowCount={pageSize}
      mobileLayout="cards"
      onRowClick={onOpenPayment}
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
      rowClickLabel={(payment) => `Open payment detail for payment ${payment.id}`}
      search={false}
      sorting={false}
    />
  );
}
