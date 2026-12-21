import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  AdminOrderCollectionsResponseSchema,
  AdminPaymentEventDetailResponseSchema,
  AdminPaymentEventsResponseSchema,
  AdminPaymentMetricsResponseSchema,
  type AdminPaymentMetricsWindow,
} from '@spareparts/contracts/admin';
import { apiClient } from './api';
import { adminQueryKeys } from './query/keys';
import { ADMIN_QUERY_STALE_TIME } from './query/query-client';

/** Permission codes for the three payments observability tiers. */
export const PAYMENTS_METRICS_PERMISSION = 'view:payments';
export const PAYMENTS_EVENTS_PERMISSION = 'view:payment-events';
export const PAYMENTS_EVENT_DETAIL_PERMISSION = 'view:payment-event-detail';

export function adminPaymentMetricsQueryOptions(window: AdminPaymentMetricsWindow) {
  return {
    queryKey: [...adminQueryKeys.payments(), 'metrics', window],
    queryFn: () =>
      apiClient.get(`/admin/payments/metrics?${new URLSearchParams({ window })}`, {
        schema: AdminPaymentMetricsResponseSchema,
        auth: 'required',
      }),
    staleTime: ADMIN_QUERY_STALE_TIME.payments,
  };
}

export function useAdminPaymentMetricsQuery(window: AdminPaymentMetricsWindow) {
  return useQuery(adminPaymentMetricsQueryOptions(window));
}

export function useAdminPaymentEventsQuery(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [...adminQueryKeys.payments(), 'events'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiClient.get(
        `/admin/payments/events${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`,
        { schema: AdminPaymentEventsResponseSchema, auth: 'required' },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled,
    staleTime: ADMIN_QUERY_STALE_TIME.payments,
  });
}

/** COD collection records; same tier as event listing (view:payment-events). */
export function useAdminOrderCollectionsQuery(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [...adminQueryKeys.payments(), 'collections'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiClient.get(
        `/admin/payments/collections${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`,
        { schema: AdminOrderCollectionsResponseSchema, auth: 'required' },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled,
    staleTime: ADMIN_QUERY_STALE_TIME.payments,
  });
}

export function useAdminPaymentEventQuery(eventId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: adminQueryKeys.payment(eventId ?? 'none'),
    queryFn: () =>
      apiClient.get(`/admin/payments/events/${encodeURIComponent(eventId!)}`, {
        schema: AdminPaymentEventDetailResponseSchema,
        auth: 'required',
      }),
    enabled: enabled && Boolean(eventId),
    staleTime: ADMIN_QUERY_STALE_TIME.payments,
  });
}
