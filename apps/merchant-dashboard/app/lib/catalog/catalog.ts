/**
 * Tenant catalog query composition (products list and detail).
 *
 * @remarks
 * - **Scope:** merchant-dashboard catalog data access.
 * - **Authority:** validated `/tenant/catalog` responses only.
 */

import { useQuery } from '@tanstack/react-query';
import {
  TenantProductListResponseSchema,
  TenantProductDetailResponseSchema,
} from '@spareparts/contracts/tenant';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';
import { MERCHANT_QUERY_STALE_TIME } from '../query/query-client';

export type {
  TenantProductListItem as MerchantProductListItem,
  TenantProductListResponse as MerchantProductListResponse,
  TenantProductDetailResponse as MerchantProductDetail,
} from '@spareparts/contracts/tenant';

function productListPath(filters: MerchantProductListFilters): string {
  const params = new URLSearchParams();
  params.set('page', String(filters.page ?? 1));
  params.set('pageSize', String(filters.pageSize ?? 20));
  if (filters.search) params.set('search', filters.search);
  if (filters.status) params.set('status', filters.status);
  return `/tenant/catalog/products?${params.toString()}`;
}

export interface MerchantProductListFilters {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: 'draft' | 'published' | 'inactive';
}

/**
 * Creates query options for the tenant products list.
 *
 * @param filters - Search, status, and pagination filters.
 * @returns TanStack Query options for the validated list envelope.
 */
export function merchantProductListQueryOptions(filters: MerchantProductListFilters = {}) {
  return {
    queryKey: merchantQueryKeys.products(filters as Record<string, unknown>),
    queryFn: () =>
      apiClient.get(productListPath(filters), {
        schema: TenantProductListResponseSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

/**
 * Creates query options for one tenant product detail.
 *
 * @param productId - Product identifier from the list surface.
 * @returns TanStack Query options for the validated detail.
 */
export function merchantProductDetailQueryOptions(productId: string) {
  return {
    queryKey: merchantQueryKeys.product(productId),
    queryFn: () =>
      apiClient.get(`/tenant/catalog/products/${encodeURIComponent(productId)}`, {
        schema: TenantProductDetailResponseSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

/**
 * Subscribes to the tenant products list.
 */
export function useMerchantProductListQuery(filters: MerchantProductListFilters = {}) {
  return useQuery(merchantProductListQueryOptions(filters));
}

/**
 * Subscribes to one tenant product detail.
 */
export function useMerchantProductDetailQuery(productId: string) {
  return useQuery(merchantProductDetailQueryOptions(productId));
}

export interface MerchantProductListQueryState {
  pageIndex: number;
  pageSize: number;
  search?: string;
  status?: 'draft' | 'published' | 'inactive';
}

/**
 * Parses shareable products-list URL state conservatively.
 *
 * @param searchParams - Incoming URL search parameters.
 * @returns Normalized pagination and filter state.
 */
export function parseMerchantProductListSearchParams(
  searchParams: URLSearchParams,
): MerchantProductListQueryState {
  const page = Math.max(1, Number.parseInt(searchParams.get('page') ?? '1', 10) || 1);
  const pageSizeRaw = Number.parseInt(searchParams.get('page_size') ?? '20', 10) || 20;
  const pageSize = Math.min(100, Math.max(1, pageSizeRaw));
  const search = searchParams.get('q')?.trim() || undefined;
  const statusRaw = searchParams.get('status');
  const status =
    statusRaw === 'draft' || statusRaw === 'published' || statusRaw === 'inactive'
      ? statusRaw
      : undefined;
  return { pageIndex: page - 1, pageSize, search, status };
}
