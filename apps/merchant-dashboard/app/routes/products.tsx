/**
 * Defines the tenant products directory route.
 *
 * @remarks
 * - **Scope:** merchant-dashboard products list (TENANTUI11-050).
 * - **Authority:** shareable URL state, validated server-paginated queries.
 * - **Invariants:** permission-gated; cross-tenant data can never render.
 */

import type { PaginationState } from '@tanstack/react-table';
import { Plus, RefreshCw } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router';


import type { Route } from './+types/products';

import { MerchantFilterBar } from '../components/filter-bar';
import {
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
  MerchantButton,
} from '../components/page';
import { MerchantProductListTable } from '../components/catalog';
import { ProductMobileCardList } from '../components/catalog/product-mobile-card-list';
import { MobilePagination } from '../components/lists/mobile-pagination';
import { formatResultRange, usePagedResultsFocus } from '../lib/pagination/paged-results';
import { getMerchantRouteMeta } from '../lib/navigation';
import { createMerchantPrefetchLoader } from '../lib/query/prefetch';
import {
  merchantProductListQueryOptions,
  parseMerchantProductListSearchParams,
  useMerchantProductListQuery,
} from '../lib/catalog';
import { can, useMerchantAuth } from '../lib/auth';

/**
 * Provides document metadata for the products route.
 */
export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('products');
}

/**
 * Prefetches the products-list query represented by the shareable URL.
 */
export const clientLoader = createMerchantPrefetchLoader((args) => {
  const searchParams = new URL(args.request.url).searchParams;
  const state = parseMerchantProductListSearchParams(searchParams);
  return {
    warmup: [
      merchantProductListQueryOptions({
        page: state.pageIndex + 1,
        pageSize: state.pageSize,
        search: state.search,
        status: state.status,
      }),
    ],
  };
});

const productStatusLabels: Record<string, string> = {
  draft: 'Draft',
  published: 'Published',
  inactive: 'Inactive',
};

/**
 * Renders the permission-gated tenant products directory.
 */
export default function ProductsRoute() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const listState = parseMerchantProductListSearchParams(searchParams);
  const { containerProps: productPagedProps } = usePagedResultsFocus(listState.pageIndex);
  const productsQuery = useMerchantProductListQuery({
    page: listState.pageIndex + 1,
    pageSize: listState.pageSize,
    search: listState.search,
    status: listState.status,
  });
  const hasActiveFilters = Boolean(listState.search || listState.status);
  const { state: authState } = useMerchantAuth();
  const canCreate =
    authState.status === 'authenticated' && can(authState.user.permissions, 'act', 'catalog');
  const updatePagination = (pagination: PaginationState) => {
    const next = new URLSearchParams(searchParams);
    if (pagination.pageIndex > 0) next.set('page', String(pagination.pageIndex + 1));
    else next.delete('page');
    if (pagination.pageSize !== 20) next.set('page_size', String(pagination.pageSize));
    else next.delete('page_size');
    setSearchParams(next);
  };

  return (
    <MerchantPage>
      <MerchantPageHeader
        title="Products"
        description="Products, pricing, and listing status for your store."
        metadata={
          <>
            <MerchantLastRefreshed refreshedAt={productsQuery.dataUpdatedAt || undefined} />
          </>
        }
        actions={
          <>
            {canCreate ? (
              <MerchantButton onClick={() => navigate('/products/new')} type="button">
                <Plus aria-hidden="true" />
                Add product
              </MerchantButton>
            ) : null}
            <MerchantButton
              className="hidden sm:inline-flex"
              disabled={productsQuery.isFetching}
              onClick={() => void productsQuery.refetch()}
              type="button"
              variant="outline"
            >
              <RefreshCw
                aria-hidden="true"
                className={productsQuery.isFetching ? 'animate-spin' : undefined}
              />
              {productsQuery.isFetching ? 'Refreshing…' : 'Refresh'}
            </MerchantButton>
          </>
        }
      />

      <MerchantSection>
        <div className="space-y-3">
          <MerchantFilterBar
            filters={[
              {
                type: 'select',
                key: 'status',
                label: 'Status',
                allLabel: 'All statuses',
                options: Object.entries(productStatusLabels).map(([value, label]) => ({
                  value,
                  label,
                })),
              },
            ]}
            search={{
              key: 'q',
              label: 'Search products',
              placeholder: 'Search by name or SKU',
            }}
          />
          <div className="outline-none sm:hidden" {...productPagedProps}>
            <ProductMobileCardList
              data={productsQuery.data}
              hasActiveFilters={hasActiveFilters}
              isError={productsQuery.isError}
              isPending={productsQuery.isPending}
              onRetry={() => void productsQuery.refetch()}
            />
            {productsQuery.data ? (
              <MobilePagination
                label="Product pages"
                pageIndex={listState.pageIndex}
                totalPages={productsQuery.data.totalPages}
                range={formatResultRange(
                  productsQuery.data.items.length > 0
                    ? listState.pageIndex * listState.pageSize + 1
                    : 0,
                  listState.pageIndex * listState.pageSize +
                    productsQuery.data.items.length,
                  productsQuery.data.totalItems,
                )}
                onPageChange={(pageIndex) =>
                  updatePagination({ pageIndex, pageSize: listState.pageSize })
                }
              />
            ) : null}
          </div>
          <div className="hidden sm:block">
            <MerchantProductListTable
              data={productsQuery.data}
              dataUpdatedAt={productsQuery.dataUpdatedAt}
              error={productsQuery.error}
              hasActiveFilters={hasActiveFilters}
              isError={productsQuery.isError}
              isPending={productsQuery.isPending}
              onOpenProduct={(product) => navigate(`/products/${encodeURIComponent(product.id)}`)}
              onPaginationChange={updatePagination}
              onRetry={() => void productsQuery.refetch()}
              pageIndex={listState.pageIndex}
              pageSize={listState.pageSize}
            />
          </div>
        </div>
      </MerchantSection>

    </MerchantPage>
  );
}
