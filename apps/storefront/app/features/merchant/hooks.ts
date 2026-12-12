import { useQuery } from '@tanstack/react-query';

import { merchantProfileQueryOptions } from './queries';

/** Customer-visible merchant profile hook. */
export function useMerchantProfile(tenantId: string | undefined) {
  return useQuery({
    ...merchantProfileQueryOptions(tenantId ?? ''),
    enabled: Boolean(tenantId),
  });
}
