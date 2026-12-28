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
import { formatResultRange, usePagedResultsFocus } from '../lib/pagination/paged-results';
import { MobilePagination } from '../components/lists/mobile-pagination';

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
  const { containerProps: ordersPagedProps } = usePagedResultsFocus(listState.pageIndex);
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
        mobileBell
        description="Orders, payment outcomes, and fulfillment state for your store."
        metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
      />
      <MerchantSection>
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
          <div className="outline-none sm:hidden" {...ordersPagedProps}>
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
              <MobilePagination
                label="Order pages"
                pageIndex={listState.pageIndex}
                totalPages={query.data.pagination.totalPages}
                range={formatResultRange(
                  query.data.orders.length > 0
                    ? listState.pageIndex * listState.pageSize + 1
                    : 0,
                  listState.pageIndex * listState.pageSize + query.data.orders.length,
                  query.data.pagination.total,
                )}
                onPageChange={(pageIndex) =>
                  updatePagination({ pageIndex, pageSize: listState.pageSize })
                }
              />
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
