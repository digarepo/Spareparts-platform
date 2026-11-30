import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AdminProfileResponseSchema, type AdminProfileUpdate } from '@spareparts/contracts/admin';
import { apiClient } from './api';
import { adminQueryKeys } from './query/keys';
import { ADMIN_QUERY_STALE_TIME } from './query/query-client';

/** Permission codes for the self-service profile surface. */
export const PROFILE_VIEW_PERMISSION = 'view:profile';
export const PROFILE_ACT_PERMISSION = 'act:profile';

export function useAdminProfileQuery(enabled: boolean) {
  return useQuery({
    queryKey: [...adminQueryKeys.all, 'profile'] as const,
    queryFn: () =>
      apiClient.get('/admin/profile', {
        schema: AdminProfileResponseSchema,
        auth: 'required',
      }),
    enabled,
    staleTime: ADMIN_QUERY_STALE_TIME.profile,
  });
}

export function useAdminProfileUpdateMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: AdminProfileUpdate) =>
      apiClient.patch('/admin/profile', input, {
        schema: AdminProfileResponseSchema,
        auth: 'required',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [...adminQueryKeys.all, 'profile'] });
    },
  });
}
