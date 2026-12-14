import { useQuery } from '@tanstack/react-query';
import {
  SearchConfigurationListSchema,
  SearchIndexStatusSchema,
  SearchConfigMutationResponseSchema,
  SearchReindexResponseSchema,
} from '@spareparts/contracts/search';
import { apiClient } from './api';
import { adminQueryKeys } from './query/keys';

export const searchHealthOptions = () => ({
  queryKey: [...adminQueryKeys.searchGovernance(), 'health'],
  queryFn: () =>
    apiClient.get('/admin/search/index-status', {
      schema: SearchIndexStatusSchema,
      auth: 'required',
    }),
  staleTime: 30_000,
});
export function useSearchConfiguration(
  scope: 'global' | 'tenant',
  tenantId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...adminQueryKeys.searchGovernance(), 'configuration', scope, tenantId],
    queryFn: () =>
      apiClient.get(
        `/admin/search/configuration?${new URLSearchParams({ scope, ...(scope === 'tenant' ? { tenantId } : {}) })}`,
        { schema: SearchConfigurationListSchema, auth: 'required' },
      ),
    enabled,
    staleTime: 30_000,
  });
}
export function saveSearchConfiguration(kind: 'synonym' | 'weight', input: unknown) {
  return apiClient.post(`/admin/search/${kind === 'synonym' ? 'synonyms' : 'weights'}`, input, {
    schema: SearchConfigMutationResponseSchema,
    auth: 'required',
  });
}
export function rebuildSearch(input: unknown) {
  return apiClient.post('/admin/search/reindex', input, {
    schema: SearchReindexResponseSchema.refine((result) => result.state === 'ready'),
    auth: 'required',
  });
}
