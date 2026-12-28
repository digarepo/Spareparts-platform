/** Tenant fulfillment directory route with URL-backed filters and server pagination. */

import { useNavigate, useSearchParams } from 'react-router';
import type { PaginationState } from '@tanstack/react-table';
import type { Route } from './+types/fulfillment';
import { MerchantFilterBar } from '../components/filter-bar';
import { MerchantFulfillmentListTable } from '../components/fulfillment';
import { FulfillmentMobileCardList } from '../components/fulfillment/fulfillment-mobile-card-list';
import { MobilePagination } from '../components/lists/mobile-pagination';
import { formatResultRange, usePagedResultsFocus } from '../lib/pagination/paged-results';
import {
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
} from '../components/page';
import {
  defaultMerchantFulfillmentPageSize,
  merchantFulfillmentsQueryOptions,
  parseMerchantFulfillmentSearchParams,
  useMerchantFulfillmentsQuery,
} from '../lib/fulfillment';
import { getMerchantRouteMeta } from '../lib/navigation';
import { createMerchantPrefetchLoader } from '../lib/query/prefetch';

const fulfillmentStatusOptions = [
  ['created', 'Created'],
  ['processing', 'Processing'],
  ['packed', 'Packed'],
  ['ready_for_pickup', 'Ready for pickup'],
  ['dispatched', 'Dispatched'],
  ['completed', 'Completed'],
  ['cancelled', 'Cancelled'],
] as const;

export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('fulfillment');
}

export const clientLoader = createMerchantPrefetchLoader((args) => {
  const searchParams = new URL(args.request.url).searchParams;
  const state = parseMerchantFulfillmentSearchParams(searchParams);
  return {
    warmup: [
      merchantFulfillmentsQueryOptions({
        page: state.pageIndex + 1,
        pageSize: state.pageSize,
        status: state.status,
        search: state.search,
      }),
    ],
  };
});

export default function FulfillmentRoute() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const listState = parseMerchantFulfillmentSearchParams(searchParams);
  const { containerProps: fulfillmentPagedProps } = usePagedResultsFocus(listState.pageIndex);
  const query = useMerchantFulfillmentsQuery({
    page: listState.pageIndex + 1,
    pageSize: listState.pageSize,
    status: listState.status,
    search: listState.search,
  });

  function updatePagination(pagination: PaginationState) {
    const next = new URLSearchParams(searchParams);
    if (pagination.pageIndex > 0) next.set('page', String(pagination.pageIndex + 1));
    else next.delete('page');
    if (pagination.pageSize !== defaultMerchantFulfillmentPageSize)
      next.set('page_size', String(pagination.pageSize));
    else next.delete('page_size');
    setSearchParams(next);
  }

  return (
    <MerchantPage>
      <MerchantPageHeader
        title="Fulfillment"
        description="Packing, shipment and delivery for your orders."
        metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
      />
      <MerchantSection>
        <div className="space-y-3">
          <MerchantFilterBar
            search={{
              key: 'q',
              label: 'Search fulfillments',
              placeholder: 'Search by fulfillment or order ID',
            }}
            filters={[
              {
                type: 'select',
                key: 'status',
                label: 'Status',
                allLabel: 'All statuses',
                options: fulfillmentStatusOptions.map(([value, label]) => ({ value, label })),
              },
            ]}
          />
          <div className="outline-none sm:hidden" {...fulfillmentPagedProps}>
            <FulfillmentMobileCardList
              data={query.data}
              hasActiveFilters={Boolean(listState.search ?? listState.status)}
              isError={query.isError}
              isPending={query.isPending}
              onRetry={() => void query.refetch()}
            />
            {query.data && query.data.pagination.totalPages > 1 ? (
              <MobilePagination
                label="Fulfillment pages"
                pageIndex={listState.pageIndex}
                totalPages={query.data.pagination.totalPages}
                range={formatResultRange(
                  query.data.fulfillments.length > 0
                    ? listState.pageIndex * listState.pageSize + 1
                    : 0,
                  listState.pageIndex * listState.pageSize +
                    query.data.fulfillments.length,
                  query.data.pagination.total,
                )}
                onPageChange={(pageIndex) =>
                  updatePagination({ pageIndex, pageSize: listState.pageSize })
                }
              />
            ) : null}
          </div>
          <div className="hidden sm:block">
            <MerchantFulfillmentListTable
              data={query.data}
              dataUpdatedAt={query.dataUpdatedAt}
              error={query.error}
              hasActiveFilters={Boolean(listState.search ?? listState.status)}
              isError={query.isError}
              isPending={query.isPending}
              onOpenFulfillment={(fulfillment) => void navigate(`/fulfillment/${fulfillment.id}`)}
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
