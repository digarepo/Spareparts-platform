/** Merchant inventory query composition backed by the canonical `/inventory` API. */

import { keepPreviousData, useQuery } from '@tanstack/react-query';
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
  sellableOnly?: boolean;
  /** Requires positive sellable availability (on_hand - reserved - allocated). */
  inStockOnly?: boolean;
  catalogVariantId?: string;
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
  if (filters.sellableOnly) params.set('sellable', 'true');
  if (filters.inStockOnly) params.set('in_stock', 'true');
  if (filters.catalogVariantId) params.set('variantId', filters.catalogVariantId);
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
export function merchantInventoryListQueryOptions(
  filters: MerchantInventoryListFilters = {},
  options?: { enabled?: boolean },
) {
  return {
    queryKey: merchantQueryKeys.inventory(filters as Record<string, unknown>),
    queryFn: async (): Promise<InventoryOperationalListResponse> =>
      apiClient.get(inventoryListPath(filters), {
        schema: InventoryOperationalListResponseSchema,
        auth: 'required',
      }),
    enabled: options?.enabled ?? true,
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

/** Subscribes to the tenant inventory list. */
export function useMerchantInventoryListQuery(
  filters: MerchantInventoryListFilters = {},
  options?: { enabled?: boolean },
) {
  return useQuery(merchantInventoryListQueryOptions(filters, options));
}

function untrackedVariantsPath(search: string | undefined, page: number, limit: number): string {
  const params = new URLSearchParams();
  params.set('page', String(page));
  params.set('limit', String(limit));
  if (search) params.set('search', search);
  return `/inventory/untracked-variants?${params.toString()}`;
}

/**
 * Subscribes to one page of variants awaiting explicit inventory
 * initialization.
 *
 * @remarks
 * The untracked list owns its search term, query key, page state, count,
 * loading, error and retry behavior; nothing about the tracked inventory
 * pages governs it. Pagination is the shared replacement contract: each
 * page replaces the previous one and `placeholderData` keeps the last
 * page visible while the next loads.
 */
export function useMerchantUntrackedVariantsQuery(
  search: string | undefined,
  page: number,
  pageSize = 20,
) {
  const term = search?.trim() || undefined;
  return useQuery({
    queryKey: merchantQueryKeys.inventory({ untracked: true, search: term, page, pageSize }),
    queryFn: async (): Promise<InventoryUntrackedVariantsResponse> =>
      apiClient.get(untrackedVariantsPath(term, page + 1, pageSize), {
        schema: InventoryUntrackedVariantsResponseSchema,
        auth: 'required',
      }),
    placeholderData: keepPreviousData,
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  });
}

/**
 * Subscribes to one page of the sellable catalog for the in-store sale
 * workflow.
 *
 * @remarks
 * Search executes on the server across product name, variant name and SKU so
 * a term only present on a later page is still found from the first input.
 * Ordering is stable and deterministic server-side; pagination is the shared
 * replacement contract (each page replaces the previous one).
 */
export function useMerchantSellCatalogQuery(search: string, page: number, pageSize = 20) {
  const term = search.trim() || undefined;
  // Default browsing shows only variants with positive sellable availability.
  // An explicit search widens to sellable rows regardless of stock so the
  // merchant can see a zero-stock item exists and why it cannot be picked.
  const inStockOnly = term === undefined;
  return useQuery({
    queryKey: merchantQueryKeys.inventory({
      sell: true,
      search: term,
      page,
      pageSize,
      inStockOnly,
    }),
    queryFn: async (): Promise<InventoryOperationalListResponse> =>
      apiClient.get(
        inventoryListPath({
          page: page + 1,
          pageSize,
          search: term,
          sellableOnly: true,
          inStockOnly,
        }),
        {
          schema: InventoryOperationalListResponseSchema,
          auth: 'required',
        },
      ),
    placeholderData: keepPreviousData,
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  });
}

export type { InventoryOperationalListItem };
