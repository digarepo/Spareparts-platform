import { useQuery } from '@tanstack/react-query';
import { AdminPoliciesListResponseSchema } from '@spareparts/contracts/admin';
import { apiClient } from './api';
import { adminQueryKeys } from './query/keys';
import { ADMIN_QUERY_STALE_TIME } from './query/query-client';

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

export function useAdminPoliciesQuery() {
  return useQuery(adminPoliciesQueryOptions());
}
