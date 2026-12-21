import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FulfillmentViewSchema,
  ShipmentTrackingViewSchema,
  ShipmentViewSchema,
  TenantFulfillmentListResponseSchema,
  type AppendTrackingEventRequest,
  type CreateFulfillmentRequest,
  type CreateShipmentRequest,
  type RecordDeliveryConfirmationRequest,
  type TransitionFulfillmentRequest,
  type TransitionShipmentRequest,
} from '@spareparts/contracts/fulfillment-delivery';
import { ApiError, apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';
import { MERCHANT_QUERY_STALE_TIME } from '../query/query-client';

export const defaultMerchantFulfillmentPageSize = 20;

/** Parses the shareable fulfillment-list URL state. */
export function parseMerchantFulfillmentSearchParams(searchParams: URLSearchParams): {
  pageIndex: number;
  pageSize: number;
  search?: string;
  status?: string;
} {
  const page = Number.parseInt(searchParams.get('page') ?? '1', 10);
  const pageSize = Number.parseInt(
    searchParams.get('page_size') ?? String(defaultMerchantFulfillmentPageSize),
    10,
  );
  return {
    pageIndex: Number.isInteger(page) && page > 0 ? page - 1 : 0,
    pageSize:
      Number.isInteger(pageSize) && pageSize > 0 ? pageSize : defaultMerchantFulfillmentPageSize,
    search: searchParams.get('q')?.trim() || undefined,
    status: searchParams.get('status') ?? undefined,
  };
}

export interface MerchantFulfillmentFilters {
  page?: number;
  pageSize?: number;
  status?: string;
  search?: string;
}

function listPath(filters: MerchantFulfillmentFilters) {
  const params = new URLSearchParams();
  params.set('page', String(filters.page ?? 1));
  params.set('limit', String(filters.pageSize ?? 20));
  if (filters.status) params.set('status', filters.status);
  if (filters.search) params.set('search', filters.search);
  return `/fulfillments?${params}`;
}

export function merchantFulfillmentsQueryOptions(filters: MerchantFulfillmentFilters) {
  return {
    queryKey: merchantQueryKeys.fulfillments(filters as Record<string, unknown>),
    queryFn: () =>
      apiClient.get(listPath(filters), {
        schema: TenantFulfillmentListResponseSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

export function useMerchantFulfillmentsQuery(filters: MerchantFulfillmentFilters) {
  return useQuery(merchantFulfillmentsQueryOptions(filters));
}

export function useMerchantFulfillmentQuery(fulfillmentId: string) {
  return useQuery({
    queryKey: merchantQueryKeys.fulfillment(fulfillmentId),
    queryFn: () =>
      apiClient.get(`/fulfillments/${fulfillmentId}`, {
        schema: FulfillmentViewSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  });
}

/** Shipments belonging to a fulfillment, filtered server-side. */
export function useMerchantFulfillmentShipmentsQuery(fulfillmentId: string) {
  return useQuery({
    queryKey: [...merchantQueryKeys.fulfillment(fulfillmentId), 'shipments'],
    queryFn: () =>
      apiClient.get(`/shipments?fulfillmentId=${encodeURIComponent(fulfillmentId)}`, {
        schema: z.array(ShipmentViewSchema),
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
    enabled: Boolean(fulfillmentId),
  });
}

/**
 * Append-only tracking timeline and immutable delivery confirmation for one shipment.
 * The backend truthfully returns 404 before any event exists; that is an empty timeline, not a failure.
 */
export function useMerchantShipmentTrackingQuery(shipmentId: string | undefined) {
  return useQuery({
    queryKey: [...merchantQueryKeys.shipment(shipmentId ?? 'none'), 'tracking'],
    queryFn: async () => {
      try {
        return await apiClient.get(`/shipments/${shipmentId}/tracking`, {
          schema: ShipmentTrackingViewSchema,
          auth: 'required',
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          return { shipmentId: shipmentId ?? '', events: [] };
        }
        throw error;
      }
    },
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
    enabled: Boolean(shipmentId),
  });
}

export function useMerchantShipmentQuery(shipmentId: string | undefined) {
  return useQuery({
    queryKey: merchantQueryKeys.shipment(shipmentId ?? 'none'),
    queryFn: () =>
      apiClient.get(`/shipments/${shipmentId}`, { schema: ShipmentViewSchema, auth: 'required' }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
    enabled: Boolean(shipmentId),
  });
}

/** Generates the correlation id echoed back by the API so mutation receipts are truthful. */
function correlationHeaders() {
  return { 'x-correlation-id': crypto.randomUUID() };
}

function useInvalidateFulfillment() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: [...merchantQueryKeys.all, 'fulfillments'] });
}

export function useMerchantFulfillmentTransitionMutation(fulfillmentId: string) {
  const invalidate = useInvalidateFulfillment();
  return useMutation({
    mutationFn: async (input: TransitionFulfillmentRequest) => {
      const headers = correlationHeaders();
      const view = await apiClient.patch(`/fulfillments/${fulfillmentId}/status`, input, {
        schema: FulfillmentViewSchema,
        auth: 'required',
        headers,
      });
      return { view, correlationId: headers['x-correlation-id'] };
    },
    onSuccess: invalidate,
  });
}

export function useMerchantCreateFulfillmentMutation() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateFulfillment();
  return useMutation({
    mutationFn: async (input: CreateFulfillmentRequest) => {
      const headers = correlationHeaders();
      const view = await apiClient.post(`/fulfillments`, input, {
        schema: FulfillmentViewSchema,
        auth: 'required',
        headers,
      });
      return { view, correlationId: headers['x-correlation-id'] };
    },
    // Creation commits order lines, so the tenant order projection (per-line
    // fulfilled quantities and the order-scoped fulfillment list) invalidates
    // alongside the fulfillment family.
    onSuccess: async () => {
      await Promise.all([
        invalidate(),
        queryClient.invalidateQueries({ queryKey: [...merchantQueryKeys.all, 'orders'] }),
      ]);
    },
  });
}

export function useMerchantCreateShipmentMutation() {
  const invalidate = useInvalidateFulfillment();
  return useMutation({
    mutationFn: async (input: CreateShipmentRequest) => {
      const headers = correlationHeaders();
      const view = await apiClient.post(`/shipments`, input, {
        schema: ShipmentViewSchema,
        auth: 'required',
        headers,
      });
      return { view, correlationId: headers['x-correlation-id'] };
    },
    onSuccess: invalidate,
  });
}

export function useMerchantShipmentTransitionMutation(shipmentId: string) {
  const invalidate = useInvalidateFulfillment();
  return useMutation({
    mutationFn: async (input: TransitionShipmentRequest) => {
      const headers = correlationHeaders();
      const view = await apiClient.patch(`/shipments/${shipmentId}/status`, input, {
        schema: ShipmentViewSchema,
        auth: 'required',
        headers,
      });
      return { view, correlationId: headers['x-correlation-id'] };
    },
    onSuccess: invalidate,
  });
}

export function useMerchantAppendTrackingEventMutation(shipmentId: string) {
  const invalidate = useInvalidateFulfillment();
  return useMutation({
    mutationFn: async (input: AppendTrackingEventRequest) => {
      const headers = correlationHeaders();
      const view = await apiClient.post(`/shipments/${shipmentId}/tracking-events`, input, {
        schema: ShipmentTrackingViewSchema,
        auth: 'required',
        headers,
      });
      return { view, correlationId: headers['x-correlation-id'] };
    },
    onSuccess: invalidate,
  });
}

export function useMerchantRecordDeliveryConfirmationMutation(shipmentId: string) {
  const invalidate = useInvalidateFulfillment();
  return useMutation({
    mutationFn: async (input: RecordDeliveryConfirmationRequest) => {
      const headers = correlationHeaders();
      const view = await apiClient.post(`/shipments/${shipmentId}/delivery-confirmation`, input, {
        schema: ShipmentTrackingViewSchema,
        auth: 'required',
        headers,
      });
      return { view, correlationId: headers['x-correlation-id'] };
    },
    onSuccess: invalidate,
  });
}
