/** Tenant orders directory route with URL-backed filters and server pagination. */

import { useNavigate, useSearchParams } from 'react-router';
import type { PaginationState } from '@tanstack/react-table';
import type { Route } from './+types/orders';
import { MerchantFilterBar } from '../components/filter-bar';
import { MerchantOrderListTable } from '../components/orders';
import { OrderMobileCardList } from '../components/orders/order-mobile-card-list';
import {
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
} from '../components/page';
import {
  defaultMerchantOrdersPageSize,
  merchantOrdersQueryOptions,
  parseMerchantOrdersSearchParams,
  useMerchantOrdersQuery,
} from '../lib/orders';
import { getMerchantRouteMeta } from '../lib/navigation';
import { createMerchantPrefetchLoader } from '../lib/query/prefetch';

const orderStatusOptions = [
  ['pending', 'Pending'],
  ['confirmed', 'Confirmed'],
  ['in_progress', 'In progress'],
  ['shipped', 'Shipped'],
  ['completed', 'Completed'],
  ['cancelled', 'Cancelled'],
  ['failed', 'Failed'],
] as const;

export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('orders');
}

export const clientLoader = createMerchantPrefetchLoader((args) => {
  const searchParams = new URL(args.request.url).searchParams;
  const state = parseMerchantOrdersSearchParams(searchParams);
  return { warmup: [merchantOrdersQueryOptions(queryFilters(state))] };
});

function dayStartIso(date: string) {
  return `${date}T00:00:00.000Z`;
}

function dayEndIso(date: string) {
  return `${date}T23:59:59.999Z`;
}

function queryFilters(state: ReturnType<typeof parseMerchantOrdersSearchParams>) {
  return {
    page: state.pageIndex + 1,
    pageSize: state.pageSize,
    status: state.status,
    search: state.search,
    dateFrom: state.dateFrom ? dayStartIso(state.dateFrom) : undefined,
    dateTo: state.dateTo ? dayEndIso(state.dateTo) : undefined,
  };
}

export default function OrdersRoute() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const listState = parseMerchantOrdersSearchParams(searchParams);
  const query = useMerchantOrdersQuery(queryFilters(listState));

  function updatePagination(pagination: PaginationState) {
    const next = new URLSearchParams(searchParams);
    if (pagination.pageIndex > 0) next.set('page', String(pagination.pageIndex + 1));
    else next.delete('page');
    if (pagination.pageSize !== defaultMerchantOrdersPageSize)
      next.set('page_size', String(pagination.pageSize));
    else next.delete('page_size');
    setSearchParams(next);
  }

  return (
    <MerchantPage>
      <MerchantPageHeader
        title="Orders"
        description="Orders, payment outcomes, and fulfillment state for your store."
        metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
      />
      <MerchantSection title="Orders">
        <div className="space-y-3">
          <MerchantFilterBar
            search={{ key: 'q', label: 'Search orders', placeholder: 'Search by reference' }}
            filters={[
              {
                type: 'select',
                key: 'status',
                label: 'Status',
                allLabel: 'All statuses',
                options: orderStatusOptions.map(([value, label]) => ({ value, label })),
              },
              { type: 'date-range', key: 'created', label: 'Created' },
            ]}
          />
          <div className="sm:hidden">
            <OrderMobileCardList
              data={query.data}
              hasActiveFilters={Boolean(
                listState.search ?? listState.status ?? listState.dateFrom ?? listState.dateTo,
              )}
              isError={query.isError}
              isPending={query.isPending}
              onRetry={() => void query.refetch()}
            />
            {query.data && query.data.pagination.totalPages > 1 ? (
              <nav aria-label="Order pages" className="mt-3 flex items-center justify-between">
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
            <MerchantOrderListTable
              data={query.data}
              dataUpdatedAt={query.dataUpdatedAt}
              error={query.error}
              hasActiveFilters={Boolean(
                listState.search ?? listState.status ?? listState.dateFrom ?? listState.dateTo,
              )}
              isError={query.isError}
              isPending={query.isPending}
              onOpenOrder={(order) => void navigate(`/orders/${order.id}`)}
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
