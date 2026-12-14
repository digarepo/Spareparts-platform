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
    pageSize: Number.isInteger(pageSize) && pageSize > 0 ? pageSize : defaultMerchantAuditPageSize,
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
  if (filters.createdFrom)
    params.set('from', new Date(`${filters.createdFrom}T00:00:00Z`).toISOString());
  if (filters.createdTo)
    params.set('to', new Date(`${filters.createdTo}T23:59:59.999Z`).toISOString());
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

/**
 * Downloads the locked A4 PDF rendering of one audit event.
 *
 * @remarks The export endpoint streams binary evidence rather than JSON, so
 * the download bypasses the contract-validated JSON client while preserving
 * the same authorization and correlation headers. The browser receives the
 * file through an object URL and a temporary anchor; nothing is persisted
 * client-side beyond the user-visible download.
 */
export async function downloadAuditEventPdf(eventRef: string): Promise<void> {
  const { API_BASE_URL } = await import('../api/config');
  const { createCorrelationId } = await import('../api/correlation');
  const { getStoredAccessToken } = await import('../auth/session-storage');
  const correlationId = createCorrelationId();
  const token = getStoredAccessToken();
  const response = await fetch(
    `${API_BASE_URL}/tenant/audit/${encodeURIComponent(eventRef)}/export`,
    {
      headers: {
        Accept: 'application/pdf',
        'x-correlation-id': correlationId,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    },
  );
  if (!response.ok) {
    throw new Error(`Audit export failed with status ${response.status}`);
  }
  const blob = await response.blob();
  const safeRef = eventRef.replace(/[^A-Za-z0-9_-]+/g, '-');
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `audit-evidence-${safeRef}.pdf`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
