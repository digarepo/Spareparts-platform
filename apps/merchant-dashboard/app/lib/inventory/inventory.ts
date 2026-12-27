/** Merchant inventory query composition backed by the canonical `/inventory` API. */

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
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
 * Subscribes to variants awaiting explicit inventory initialization as an
 * independently paginated accumulation.
 *
 * @remarks
 * The untracked list owns its search term, query key, page state, count,
 * loading, error and retry behavior; nothing about the tracked inventory
 * pages governs it. Loaded pages accumulate with deduplication by variant
 * identity, and invalidation refetches exactly the loaded window so the
 * merchant keeps their place when a variant leaves the list.
 */
export function useMerchantUntrackedVariantsQuery(search?: string, pageSize = 20) {
  const term = search?.trim() || undefined;
  return useInfiniteQuery({
    queryKey: merchantQueryKeys.inventory({ untracked: true, search: term, pageSize }),
    initialPageParam: 1,
    queryFn: async ({ pageParam }): Promise<InventoryUntrackedVariantsResponse> =>
      apiClient.get(untrackedVariantsPath(term, pageParam, pageSize), {
        schema: InventoryUntrackedVariantsResponseSchema,
        auth: 'required',
      }),
    getNextPageParam: (page) =>
      page.pagination.page < page.pagination.totalPages ? page.pagination.page + 1 : undefined,
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  });
}

/** Flattens accumulated untracked pages, deduplicating by variant identity. */
export function flattenUntrackedPages(
  pages: InventoryUntrackedVariantsResponse[] | undefined,
): InventoryUntrackedVariantsResponse['items'] {
  if (!pages) return [];
  const seen = new Set<string>();
  const items: InventoryUntrackedVariantsResponse['items'] = [];
  for (const page of pages) {
    for (const item of page.items) {
      if (seen.has(item.catalogVariantId)) continue;
      seen.add(item.catalogVariantId);
      items.push(item);
    }
  }
  return items;
}

/**
 * Subscribes to the sellable catalog for the in-store sale workflow as a
 * server-searched, server-paginated accumulation.
 *
 * @remarks
 * Search executes on the server across product name, variant name and SKU so
 * a term only present on the final page is still found from the first input.
 * Ordering is stable and deterministic server-side, so appended pages never
 * duplicate or omit rows under concurrent mutation of unrelated rows.
 */
export function useMerchantSellCatalogQuery(search: string, pageSize = 20) {
  const term = search.trim() || undefined;
  return useInfiniteQuery({
    queryKey: merchantQueryKeys.inventory({ sell: true, search: term, pageSize }),
    initialPageParam: 1,
    queryFn: async ({ pageParam }): Promise<InventoryOperationalListResponse> =>
      apiClient.get(
        inventoryListPath({ page: pageParam, pageSize, search: term, sellableOnly: true }),
        {
          schema: InventoryOperationalListResponseSchema,
          auth: 'required',
        },
      ),
    getNextPageParam: (page) =>
      page.pagination.page < page.pagination.totalPages ? page.pagination.page + 1 : undefined,
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  });
}

/** Flattens accumulated sell-catalog pages, deduplicating by inventory identity. */
export function flattenInventoryPages(
  pages: InventoryOperationalListResponse[] | undefined,
): InventoryOperationalListResponse['items'] {
  if (!pages) return [];
  const seen = new Set<string>();
  const items: InventoryOperationalListResponse['items'] = [];
  for (const page of pages) {
    for (const item of page.items) {
      if (seen.has(item.inventoryId)) continue;
      seen.add(item.inventoryId);
      items.push(item);
    }
  }
  return items;
}

export type { InventoryOperationalListItem };
