/** Tenant payment outcomes route: privacy-safe summaries and the outcomes directory. */

import { useNavigate, useSearchParams } from 'react-router';
import type { PaginationState } from '@tanstack/react-table';
import type { Route } from './+types/payments';
import { MerchantFilterBar } from '../components/filter-bar';
import { MerchantPaymentListTable } from '../components/payments';
import { PaymentMobileCardList } from '../components/payments/payment-mobile-card-list';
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
              {(
                [
                  ['Paid', summary.counts.paid, 'Payment succeeded, authorized or held'],
                  ['Unpaid', summary.counts.unpaid, 'Payment still pending or processing'],
                  ['Failed', summary.counts.failed, 'Every payment episode failed, expired or was cancelled'],
                  ['Refunded', summary.counts.refunded, 'Covering payment was refunded'],
                ] as const
              ).map(([label, count, meaning]) => (
                <div key={label} className="rounded-lg border border-border p-3">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums">{count}</dd>
                  <dd className="mt-0.5 text-xs text-muted-foreground">{meaning}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs text-muted-foreground">
              Counts are per order: an order whose customer retried after a failure is counted
              once, by its outcome.
            </p>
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
          <div className="sm:hidden">
            <PaymentMobileCardList
              data={query.data}
              hasActiveFilters={Boolean(listState.search ?? listState.status)}
              isError={query.isError}
              isPending={query.isPending}
              onRetry={() => void query.refetch()}
            />
            {query.data && query.data.pagination.totalPages > 1 ? (
              <nav
                aria-label="Payment pages"
                className="mt-3 flex items-center justify-between"
              >
                <button
                  type="button"
                  disabled={listState.pageIndex === 0}
                  onClick={() =>
                    updatePagination({
                      pageIndex: listState.pageIndex - 1,
                      pageSize: listState.pageSize,
                    })
                  }
                  className="min-h-11 rounded-lg border border-border bg-card px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70 disabled:opacity-50"
                >
                  Previous
                </button>
                <span className="text-sm text-muted-foreground">
                  {`Page ${listState.pageIndex + 1} of ${query.data.pagination.totalPages}`}
                </span>
                <button
                  type="button"
                  disabled={listState.pageIndex + 1 >= query.data.pagination.totalPages}
                  onClick={() =>
                    updatePagination({
                      pageIndex: listState.pageIndex + 1,
                      pageSize: listState.pageSize,
                    })
                  }
                  className="min-h-11 rounded-lg border border-border bg-card px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70 disabled:opacity-50"
                >
                  Next
                </button>
              </nav>
            ) : null}
          </div>
          <div className="hidden sm:block">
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
        </div>
      </MerchantSection>
    </MerchantPage>
  );
}
