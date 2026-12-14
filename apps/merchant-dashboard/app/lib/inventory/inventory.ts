/** Merchant inventory query composition backed by the canonical `/inventory` API. */

import { useQuery } from '@tanstack/react-query';
import {
  InventoryOperationalListResponseSchema,
  InventoryUntrackedVariantsResponseSchema,
  type InventoryOperationalListItem,
  type InventoryOperationalListResponse,
  type InventoryUntrackedVariantsResponse,
} from '@spareparts/contracts/inventory';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';
import { MERCHANT_QUERY_STALE_TIME } from '../query/query-client';

export type {
  InventoryOperationalListItem as MerchantInventoryItem,
  InventoryOperationalListResponse as MerchantInventoryListResponse,
} from '@spareparts/contracts/inventory';

export interface MerchantInventoryListFilters {
  page?: number;
  pageSize?: number;
  search?: string;
}

export interface MerchantInventoryListQueryState {
  pageIndex: number;
  pageSize: number;
  search?: string;
}

export const defaultMerchantInventoryPageSize = 20;
export const merchantInventoryPageSizeOptions = [10, 20, 50] as const;

function inventoryListPath(filters: MerchantInventoryListFilters): string {
  const params = new URLSearchParams();
  params.set('page', String(filters.page ?? 1));
  params.set('limit', String(filters.pageSize ?? defaultMerchantInventoryPageSize));
  if (filters.search) params.set('search', filters.search);
  return `/inventory?${params.toString()}`;
}

/** Parses shareable inventory URL state conservatively. */
export function parseMerchantInventoryListSearchParams(
  searchParams: URLSearchParams,
): MerchantInventoryListQueryState {
  const page = Math.max(1, Number.parseInt(searchParams.get('page') ?? '1', 10) || 1);
  const pageSizeRaw =
    Number.parseInt(
      searchParams.get('page_size') ?? String(defaultMerchantInventoryPageSize),
      10,
    ) || defaultMerchantInventoryPageSize;
  const pageSize = Math.min(100, Math.max(1, pageSizeRaw));
  const search = searchParams.get('q')?.trim() || undefined;
  return { pageIndex: page - 1, pageSize, search };
}

/** Creates query options for the tenant inventory list. */
export function merchantInventoryListQueryOptions(filters: MerchantInventoryListFilters = {}) {
  return {
    queryKey: merchantQueryKeys.inventory(filters as Record<string, unknown>),
    queryFn: async (): Promise<InventoryOperationalListResponse> =>
      apiClient.get(inventoryListPath(filters), {
        schema: InventoryOperationalListResponseSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

/** Subscribes to the tenant inventory list. */
export function useMerchantInventoryListQuery(filters: MerchantInventoryListFilters = {}) {
  return useQuery(merchantInventoryListQueryOptions(filters));
}

function untrackedVariantsPath(search?: string): string {
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  const suffix = params.toString();
  return `/inventory/untracked-variants${suffix ? `?${suffix}` : ''}`;
}

/** Creates query options for variants that do not yet have inventory records. */
export function merchantUntrackedVariantsQueryOptions(search?: string) {
  return {
    queryKey: merchantQueryKeys.inventory({ untracked: true, search }),
    queryFn: async (): Promise<InventoryUntrackedVariantsResponse> =>
      apiClient.get(untrackedVariantsPath(search), {
        schema: InventoryUntrackedVariantsResponseSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

/** Subscribes to variants awaiting explicit inventory initialization. */
export function useMerchantUntrackedVariantsQuery(search?: string) {
  return useQuery(merchantUntrackedVariantsQueryOptions(search));
}

export type { InventoryOperationalListItem };
