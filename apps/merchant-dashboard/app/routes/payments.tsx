/** Tenant payment outcomes route: privacy-safe summaries and the outcomes directory. */

import { useNavigate, useSearchParams } from 'react-router';
import type { PaginationState } from '@tanstack/react-table';
import type { Route } from './+types/payments';
import { MerchantFilterBar } from '../components/filter-bar';
import { MerchantPaymentListTable } from '../components/payments';
import {
  DetailItem,
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
} from '../components/page';
import {
  defaultMerchantPaymentsPageSize,
  merchantPaymentsQueryOptions,
  parseMerchantPaymentsSearchParams,
  useMerchantPaymentOutcomesSummaryQuery,
  useMerchantPaymentsQuery,
} from '../lib/payments';
import { getMerchantRouteMeta } from '../lib/navigation';
import { createMerchantPrefetchLoader } from '../lib/query/prefetch';

const paymentStatusOptions = [
  ['pending', 'Pending'],
  ['processing', 'Processing'],
  ['authorized', 'Authorized'],
  ['held', 'Held'],
  ['succeeded', 'Succeeded'],
  ['failed', 'Failed'],
  ['cancelled', 'Cancelled'],
  ['expired', 'Expired'],
  ['refunded', 'Refunded'],
] as const;

export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('payments');
}

export const clientLoader = createMerchantPrefetchLoader((args) => {
  const searchParams = new URL(args.request.url).searchParams;
  const state = parseMerchantPaymentsSearchParams(searchParams);
  return {
    warmup: [
      merchantPaymentsQueryOptions({
        page: state.pageIndex + 1,
        pageSize: state.pageSize,
        status: state.status,
        search: state.search,
      }),
    ],
  };
});

export default function PaymentsRoute() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const listState = parseMerchantPaymentsSearchParams(searchParams);
  const query = useMerchantPaymentsQuery({
    page: listState.pageIndex + 1,
    pageSize: listState.pageSize,
    status: listState.status,
    search: listState.search,
  });
  const summaryQuery = useMerchantPaymentOutcomesSummaryQuery();

  function updatePagination(pagination: PaginationState) {
    const next = new URLSearchParams(searchParams);
    if (pagination.pageIndex > 0) next.set('page', String(pagination.pageIndex + 1));
    else next.delete('page');
    if (pagination.pageSize !== defaultMerchantPaymentsPageSize)
      next.set('page_size', String(pagination.pageSize));
    else next.delete('page_size');
    setSearchParams(next);
  }

  const summary = summaryQuery.data;

  return (
    <MerchantPage>
      <MerchantPageHeader
        title="Payments"
        description="Payment outcomes for your orders. Method types are shown; account details and customer information are never shown."
        metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
      />
      <MerchantSection title="Outcomes summary">
        {summaryQuery.isPending ? (
          <p className="text-xs text-muted-foreground" role="status">
            Loading summary.
          </p>
        ) : summary ? (
          <div className="space-y-4">
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <DetailItem label="Paid" value={String(summary.counts.paid)} />
              <DetailItem label="Unpaid" value={String(summary.counts.unpaid)} />
              <DetailItem label="Failed" value={String(summary.counts.failed)} />
              <DetailItem label="Refunded" value={String(summary.counts.refunded)} />
            </dl>
            {summary.failureReasons.length ? (
              <div>
                <h3 className="text-xs font-medium text-muted-foreground">Failure reasons</h3>
                <ul className="mt-2 space-y-1">
                  {summary.failureReasons.map((row) => (
                    <li
                      key={row.reason}
                      className="flex items-center justify-between gap-4 text-xs"
                    >
                      <span className="break-words">{row.reason}</span>
                      <span className="tabular-nums text-muted-foreground">{row.count}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground" role="alert">
            Summary is unavailable.
          </p>
        )}
      </MerchantSection>
      <MerchantSection title="Payments">
        <div className="space-y-3">
          <MerchantFilterBar
            search={{
              key: 'q',
              label: 'Search payments',
              placeholder: 'Search by payment or order ID',
            }}
            filters={[
              {
                type: 'select',
                key: 'status',
                label: 'Status',
                allLabel: 'All statuses',
                options: paymentStatusOptions.map(([value, label]) => ({ value, label })),
              },
            ]}
          />
          <MerchantPaymentListTable
            data={query.data}
            dataUpdatedAt={query.dataUpdatedAt}
            error={query.error}
            hasActiveFilters={Boolean(listState.search ?? listState.status)}
            isError={query.isError}
            isPending={query.isPending}
            onOpenPayment={(payment) => void navigate(`/payments/${payment.id}`)}
            onPaginationChange={updatePagination}
            onRetry={() => void query.refetch()}
            pageIndex={listState.pageIndex}
            pageSize={listState.pageSize}
          />
        </div>
      </MerchantSection>
    </MerchantPage>
  );
}
