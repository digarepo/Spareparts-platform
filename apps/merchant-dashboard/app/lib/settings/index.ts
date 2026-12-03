import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TenantSettingsMutationResponseSchema,
  TenantSettingsSchema,
} from '@spareparts/contracts/tenant';

import { apiClient } from '../api';
import { merchantQueryKeys } from '../query/keys';
import { MERCHANT_QUERY_STALE_TIME } from '../query/query-client';

export function merchantSettingsQueryOptions() {
  return {
    queryKey: merchantQueryKeys.settings(),
    queryFn: () =>
      apiClient.get('/tenant/settings', {
        schema: TenantSettingsSchema,
        auth: 'required',
      }),
    staleTime: MERCHANT_QUERY_STALE_TIME.staff,
  };
}

export function useMerchantSettingsQuery() {
  return useQuery(merchantSettingsQueryOptions());
}

export function useMerchantUpdateSettingsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, string | null | undefined> & { reason: string }) =>
      apiClient.patch('/tenant/settings', input, {
        schema: TenantSettingsMutationResponseSchema,
        auth: 'required',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: merchantQueryKeys.settings() });
    },
  });
}
