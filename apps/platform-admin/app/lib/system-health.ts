import { useQuery } from '@tanstack/react-query';
import { AdminSystemHealthResponseSchema } from '@spareparts/contracts/admin';
import { apiClient } from './api';
import { adminQueryKeys } from './query/keys';
import { ADMIN_QUERY_STALE_TIME } from './query/query-client';

/** Permission code for the read-only system health surface. */
export const SYSTEM_HEALTH_PERMISSION = 'view:system-health';

/** TanStack Query hook for the aggregated platform dependency posture. */
export function useSystemHealthQuery(enabled: boolean) {
  return useQuery({
    queryKey: adminQueryKeys.systemHealth(),
    queryFn: () =>
      apiClient.get('/admin/system/health', {
        schema: AdminSystemHealthResponseSchema,
        auth: 'required',
      }),
    enabled,
    staleTime: ADMIN_QUERY_STALE_TIME.systemHealth,
  });
}
