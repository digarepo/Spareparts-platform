import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  AdminPoliciesListResponseSchema,
  AdminPolicyHistoryResponseSchema,
  AdminPolicyDiffResponseSchema,
  AdminPolicyAuditResponseSchema,
  type AdminPlatformPolicy,
} from '@spareparts/contracts/admin';
import { apiClient } from './api';
import { adminQueryKeys } from './query/keys';
import { ADMIN_QUERY_STALE_TIME } from './query/query-client';

/** Formats a read-only operational policy value without treating it as financial arithmetic. */
export function formatPolicySettingValue(setting: AdminPlatformPolicy['settings'][number]): string {
  if (typeof setting.value === 'number') {
    const value = setting.value.toLocaleString('en-GB', { maximumFractionDigits: 20 });
    return `${value} ${setting.value === 1 ? setting.unit.replace(/s$/, '') : setting.unit}`;
  }
  if (typeof setting.value === 'boolean') return setting.value ? 'Enabled' : 'Disabled';
  if (setting.unit === 'ETB') return `ETB ${setting.value}`;
  return setting.value;
}

export function adminPoliciesQueryOptions() {
  return {
    queryKey: adminQueryKeys.policies(),
    queryFn: () =>
      apiClient.get('/admin/policies', {
        schema: AdminPoliciesListResponseSchema,
        auth: 'required',
      }),
    staleTime: ADMIN_QUERY_STALE_TIME.policies,
  };
}

export function useAdminPolicyHistoryQuery(policyId: string) {
  return useInfiniteQuery({
    queryKey: adminQueryKeys.policyHistory(policyId),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiClient.get(
        `/admin/policies/${encodeURIComponent(policyId)}/history${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`,
        { schema: AdminPolicyHistoryResponseSchema, auth: 'required' },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    staleTime: ADMIN_QUERY_STALE_TIME.policies,
  });
}

export function useAdminPolicyDiffQuery(
  policyId: string,
  from: string,
  to: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: adminQueryKeys.policyDiff(policyId, from, to),
    queryFn: () =>
      apiClient.get(
        `/admin/policies/${encodeURIComponent(policyId)}/diff?${new URLSearchParams({ from, to })}`,
        { schema: AdminPolicyDiffResponseSchema, auth: 'required' },
      ),
    enabled,
    staleTime: ADMIN_QUERY_STALE_TIME.policies,
  });
}

export function useAdminPolicyAuditQuery(eventId: string) {
  return useQuery({
    queryKey: adminQueryKeys.auditEvent(eventId),
    queryFn: () =>
      apiClient.get(`/admin/policies/audit/${encodeURIComponent(eventId)}`, {
        schema: AdminPolicyAuditResponseSchema,
        auth: 'required',
      }),
    staleTime: ADMIN_QUERY_STALE_TIME.policies,
  });
}

export function useAdminPoliciesQuery() {
  return useQuery(adminPoliciesQueryOptions());
}
