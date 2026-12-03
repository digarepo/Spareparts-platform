export * from './audit-format';

import { useQuery } from '@tanstack/react-query';
import {
  TenantAuditDetailSchema,
  TenantAuditListResponseSchema,
} from '@spareparts/contracts/tenant';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';
import { MERCHANT_QUERY_STALE_TIME } from '../query/query-client';

export const defaultMerchantAuditPageSize = 20;

/** Parses the shareable audit-list URL state. */
export function parseMerchantAuditSearchParams(searchParams: URLSearchParams): {
  pageIndex: number;
  pageSize: number;
  source?: string;
  outcome?: string;
  actor?: string;
  correlationId?: string;
  createdFrom?: string;
  createdTo?: string;
} {
  const page = Number.parseInt(searchParams.get('page') ?? '1', 10);
  const pageSize = Number.parseInt(
    searchParams.get('page_size') ?? String(defaultMerchantAuditPageSize),
    10,
  );
  return {
    pageIndex: Number.isInteger(page) && page > 0 ? page - 1 : 0,
    pageSize:
      Number.isInteger(pageSize) && pageSize > 0 ? pageSize : defaultMerchantAuditPageSize,
    source: searchParams.get('source') ?? undefined,
    outcome: searchParams.get('outcome') ?? undefined,
    actor: searchParams.get('actor')?.trim() || undefined,
    correlationId: searchParams.get('correlation_id')?.trim() || undefined,
    createdFrom: searchParams.get('created_from') ?? undefined,
    createdTo: searchParams.get('created_to') ?? undefined,
  };
}

export interface MerchantAuditFilters {
  page?: number;
  pageSize?: number;
  source?: string;
  outcome?: string;
  actor?: string;
  correlationId?: string;
  createdFrom?: string;
  createdTo?: string;
}

function listPath(filters: MerchantAuditFilters) {
  const params = new URLSearchParams();
  params.set('page', String(filters.page ?? 1));
  params.set('limit', String(filters.pageSize ?? 20));
  if (filters.source) params.set('source', filters.source);
  if (filters.outcome) params.set('outcome', filters.outcome);
  if (filters.actor) params.set('actor', filters.actor);
  if (filters.correlationId) params.set('correlationId', filters.correlationId);
  if (filters.createdFrom) params.set('from', new Date(`${filters.createdFrom}T00:00:00Z`).toISOString());
  if (filters.createdTo) params.set('to', new Date(`${filters.createdTo}T23:59:59.999Z`).toISOString());
  return `/tenant/audit?${params}`;
}

export function merchantAuditQueryOptions(filters: MerchantAuditFilters) {
  return {
    queryKey: merchantQueryKeys.auditEvents(filters as Record<string, unknown>),
    queryFn: () =>
      apiClient.get(listPath(filters), {
        schema: TenantAuditListResponseSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

export function useMerchantAuditQuery(filters: MerchantAuditFilters) {
  return useQuery(merchantAuditQueryOptions(filters));
}

export function useMerchantAuditEventQuery(eventRef: string) {
  return useQuery({
    queryKey: merchantQueryKeys.auditEvent(eventRef),
    queryFn: () =>
      apiClient.get(`/tenant/audit/${encodeURIComponent(eventRef)}`, {
        schema: TenantAuditDetailSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
    enabled: Boolean(eventRef),
  });
}
