import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import {
  AdminAuditActionsResponseSchema,
  AdminAuditEventDetailResponseSchema,
  AdminAuditEventsResponseSchema,
  AdminAuditExportResponseSchema,
  AdminAuditSavedViewResponseSchema,
  AdminAuditSavedViewsResponseSchema,
  type AdminAuditFilters,
} from '@spareparts/contracts/admin';
import { apiClient } from '../api';
import { adminQueryKeys } from '../query/keys';
import { ADMIN_QUERY_STALE_TIME } from '../query/query-client';

/** Permission codes for the audit explorer and its governed actions. */
export const AUDIT_VIEW_PERMISSION = 'view:audit';
export const AUDIT_ACT_PERMISSION = 'act:audit';

export function auditFiltersToSearchParams(filters: AdminAuditFilters): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of [
    'from',
    'to',
    'actor',
    'action',
    'outcome',
    'correlationId',
    'source',
  ] as const) {
    const value = filters[key];
    if (value) params.set(key, value);
  }
  return params;
}

export function auditFiltersFromSearchParams(params: URLSearchParams): AdminAuditFilters {
  const value = (key: string) => params.get(key) ?? undefined;
  return {
    from: value('from'),
    to: value('to'),
    actor: value('actor'),
    action: value('action'),
    outcome: value('outcome') as AdminAuditFilters['outcome'],
    correlationId: value('correlationId'),
    source: value('source') as AdminAuditFilters['source'],
  };
}

export function useAdminAuditEventsQuery(filters: AdminAuditFilters, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: [...adminQueryKeys.auditEvents({ ...filters, cursor: 'feed' })],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const params = auditFiltersToSearchParams(filters);
      if (pageParam) params.set('cursor', pageParam);
      const qs = params.toString();
      return apiClient.get(`/admin/audit/events${qs ? `?${qs}` : ''}`, {
        schema: AdminAuditEventsResponseSchema,
        auth: 'required',
      });
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled,
    staleTime: ADMIN_QUERY_STALE_TIME.audit,
  });
}

export function useAdminAuditActionsQuery(enabled: boolean) {
  return useQuery({
    queryKey: [...adminQueryKeys.auditEvents({}), 'actions'],
    queryFn: () =>
      apiClient.get('/admin/audit/actions', {
        schema: AdminAuditActionsResponseSchema,
        auth: 'required',
      }),
    enabled,
    staleTime: ADMIN_QUERY_STALE_TIME.audit,
  });
}

export function useAdminAuditEventQuery(eventRef: string | null) {
  return useQuery({
    queryKey: adminQueryKeys.auditEvent(eventRef ?? 'none'),
    queryFn: () =>
      apiClient.get(`/admin/audit/events/${encodeURIComponent(eventRef!)}`, {
        schema: AdminAuditEventDetailResponseSchema,
        auth: 'required',
      }),
    enabled: Boolean(eventRef),
    staleTime: ADMIN_QUERY_STALE_TIME.audit,
  });
}

export function useAdminAuditSavedViewsQuery(enabled: boolean) {
  return useQuery({
    queryKey: [...adminQueryKeys.auditEvents({}), 'saved-views'],
    queryFn: () =>
      apiClient.get('/admin/audit/views', {
        schema: AdminAuditSavedViewsResponseSchema,
        auth: 'required',
      }),
    enabled,
    staleTime: ADMIN_QUERY_STALE_TIME.audit,
  });
}

export function createAuditSavedView(input: unknown) {
  return apiClient.post('/admin/audit/views', input, {
    schema: AdminAuditSavedViewResponseSchema,
    auth: 'required',
  });
}

export function deleteAuditSavedView(viewId: string) {
  return apiClient.delete(`/admin/audit/views/${encodeURIComponent(viewId)}`, {
    auth: 'required',
  });
}

export function useAuditExportMutation() {
  return useMutation({
    mutationFn: (input: unknown) =>
      apiClient.post('/admin/audit/export', input, {
        schema: AdminAuditExportResponseSchema,
        auth: 'required',
      }),
  });
}

/** Triggers a browser download of exported CSV content. */
export function downloadAuditCsv(reference: string, csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `audit-export-${reference}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}
