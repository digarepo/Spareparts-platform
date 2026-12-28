import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TenantOrderDetailResponseSchema,
  TenantOrderListResponseSchema,
  TenantOrderTransitionResponseSchema,
  OrderCollectionLookupResponseSchema,
  OrderCollectionResponseSchema,
  type RecordOrderCollectionRequest,
  type ReverseOrderCollectionRequest,
  type TenantOrderTransitionRequest,
} from '@spareparts/contracts/checkout';
import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';
import { MERCHANT_QUERY_STALE_TIME } from '../query/query-client';

export interface MerchantOrderFilters {
  page?: number;
  pageSize?: number;
  status?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
}

function path(filters: MerchantOrderFilters) {
  const params = new URLSearchParams();
  params.set('page', String(filters.page ?? 1));
  params.set('limit', String(filters.pageSize ?? 20));
  if (filters.status) params.set('statuses', filters.status);
  if (filters.search) params.set('search', filters.search);
  if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
  if (filters.dateTo) params.set('dateTo', filters.dateTo);
  return `/orders/tenant/orders?${params}`;
}

export function merchantOrdersQueryOptions(filters: MerchantOrderFilters) {
  return {
    queryKey: merchantQueryKeys.orders(filters as Record<string, unknown>),
    queryFn: () =>
      apiClient.get(path(filters), { schema: TenantOrderListResponseSchema, auth: 'required' }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}
export function useMerchantOrdersQuery(filters: MerchantOrderFilters) {
  return useQuery(merchantOrdersQueryOptions(filters));
}
export function useMerchantOrderQuery(orderId: string) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: merchantQueryKeys.order(orderId),
    queryFn: () =>
      apiClient.get(`/orders/tenant/orders/${orderId}`, {
        schema: TenantOrderDetailResponseSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  });
  // An authorized detail read records this staff member's view server-side.
  // Invalidate the list projection so the per-staff New cue clears on return
  // rather than lingering on the stale pre-view snapshot.
  const lastViewedAt = query.data?.lastViewedAt;
  useEffect(() => {
    if (lastViewedAt) {
      queryClient.invalidateQueries({ queryKey: [...merchantQueryKeys.all, 'orders'] });
    }
  }, [lastViewedAt, queryClient]);
  return query;
}
export function useMerchantOrderTransitionMutation(orderId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TenantOrderTransitionRequest) =>
      apiClient.patch(`/orders/tenant/orders/${orderId}/status`, input, {
        schema: TenantOrderTransitionResponseSchema,
        auth: 'required',
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [...merchantQueryKeys.all, 'orders'] });
    },
  });
}

/** Reads the latest collection plus bounded history (view:collections). */
export function useMerchantOrderCollectionQuery(orderId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...merchantQueryKeys.order(orderId), 'collection'],
    queryFn: () =>
      apiClient.get(`/orders/tenant/orders/${orderId}/collection`, {
        schema: OrderCollectionLookupResponseSchema,
        auth: 'required',
      }),
    enabled,
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  });
}

/** Records a full cash collection for a COD order (act:collections). */
export function useMerchantRecordCollectionMutation(orderId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RecordOrderCollectionRequest) =>
      apiClient.post(`/orders/tenant/orders/${orderId}/collection`, input, {
        schema: OrderCollectionResponseSchema,
        auth: 'required',
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [...merchantQueryKeys.all, 'orders'] });
    },
  });
}

/**
 * Reverses an active collection as a governed record correction
 * (act:reverse-collections + step-up authentication). Never a refund.
 */
export function useMerchantReverseCollectionMutation(orderId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ReverseOrderCollectionRequest) =>
      apiClient.post(`/orders/tenant/orders/${orderId}/collection/reverse`, input, {
        schema: OrderCollectionResponseSchema,
        auth: 'required',
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [...merchantQueryKeys.all, 'orders'] });
    },
  });
}

export const defaultMerchantOrdersPageSize = 20;

/** Parses the shareable orders-list URL state. */
export function parseMerchantOrdersSearchParams(searchParams: URLSearchParams): {
  pageIndex: number;
  pageSize: number;
  search?: string;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
} {
  const page = Number.parseInt(searchParams.get('page') ?? '1', 10);
  const pageSize = Number.parseInt(
    searchParams.get('page_size') ?? String(defaultMerchantOrdersPageSize),
    10,
  );
  return {
    pageIndex: Number.isInteger(page) && page > 0 ? page - 1 : 0,
    pageSize: Number.isInteger(pageSize) && pageSize > 0 ? pageSize : defaultMerchantOrdersPageSize,
    search: searchParams.get('q')?.trim() || undefined,
    status: searchParams.get('status') ?? undefined,
    dateFrom: searchParams.get('created_from') ?? undefined,
    dateTo: searchParams.get('created_to') ?? undefined,
  };
}
