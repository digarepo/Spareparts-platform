import { useQuery } from '@tanstack/react-query';
import {
  TenantPaymentDetailSchema,
  TenantPaymentListResponseSchema,
  TenantPaymentOutcomesSummarySchema,
} from '@spareparts/contracts/payments';
import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';
import { MERCHANT_QUERY_STALE_TIME } from '../query/query-client';

export const defaultMerchantPaymentsPageSize = 20;

/** Parses the shareable payments-list URL state. */
export function parseMerchantPaymentsSearchParams(searchParams: URLSearchParams): {
  pageIndex: number;
  pageSize: number;
  search?: string;
  status?: string;
} {
  const page = Number.parseInt(searchParams.get('page') ?? '1', 10);
  const pageSize = Number.parseInt(
    searchParams.get('page_size') ?? String(defaultMerchantPaymentsPageSize),
    10,
  );
  return {
    pageIndex: Number.isInteger(page) && page > 0 ? page - 1 : 0,
    pageSize:
      Number.isInteger(pageSize) && pageSize > 0 ? pageSize : defaultMerchantPaymentsPageSize,
    search: searchParams.get('q')?.trim() || undefined,
    status: searchParams.get('status') ?? undefined,
  };
}

export interface MerchantPaymentFilters {
  page?: number;
  pageSize?: number;
  status?: string;
  search?: string;
}

function listPath(filters: MerchantPaymentFilters) {
  const params = new URLSearchParams();
  params.set('page', String(filters.page ?? 1));
  params.set('limit', String(filters.pageSize ?? 20));
  if (filters.status) params.set('status', filters.status);
  if (filters.search) params.set('search', filters.search);
  return `/payments/tenant/outcomes/list?${params}`;
}

export function merchantPaymentsQueryOptions(filters: MerchantPaymentFilters) {
  return {
    queryKey: merchantQueryKeys.payments(filters as Record<string, unknown>),
    queryFn: () =>
      apiClient.get(listPath(filters), {
        schema: TenantPaymentListResponseSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

export function useMerchantPaymentsQuery(filters: MerchantPaymentFilters) {
  return useQuery(merchantPaymentsQueryOptions(filters));
}

export function useMerchantPaymentOutcomesSummaryQuery() {
  return useQuery({
    queryKey: merchantQueryKeys.paymentSummary(),
    queryFn: () =>
      apiClient.get('/payments/tenant/outcomes/summary', {
        schema: TenantPaymentOutcomesSummarySchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  });
}

export function useMerchantPaymentQuery(paymentId: string) {
  return useQuery({
    queryKey: merchantQueryKeys.payment(paymentId),
    queryFn: () =>
      apiClient.get(`/payments/tenant/${paymentId}`, {
        schema: TenantPaymentDetailSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
    enabled: Boolean(paymentId),
  });
}
