/** Tenant fulfillment directory route with URL-backed filters and server pagination. */

import { useNavigate, useSearchParams } from 'react-router';
import type { PaginationState } from '@tanstack/react-table';
import type { Route } from './+types/fulfillment';
import { MerchantFilterBar } from '../components/filter-bar';
import { MerchantFulfillmentListTable } from '../components/fulfillment';
import { FulfillmentMobileCardList } from '../components/fulfillment/fulfillment-mobile-card-list';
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
      <MerchantSection title="Fulfillments">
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
          <div className="sm:hidden">
            <FulfillmentMobileCardList
              data={query.data}
              hasActiveFilters={Boolean(listState.search ?? listState.status)}
              isError={query.isError}
              isPending={query.isPending}
              onRetry={() => void query.refetch()}
            />
            {query.data && query.data.pagination.totalPages > 1 ? (
              <nav
                aria-label="Fulfillment pages"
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
