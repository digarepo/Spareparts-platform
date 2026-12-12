import { queryOptions } from '@tanstack/react-query';

import { api } from '../../lib/api';
import { MerchantProfileViewSchema, type MerchantProfileView } from '../../lib/contracts';
import { queryKeys } from '../../lib/query';

/**
 * Merchant profile query definitions.
 *
 * @remarks Merchant profiles are public business identity reads under the
 * `public` actor; they are not tenant-namespaced because a buyer may review
 * any seller on the marketplace.
 */
export function merchantProfileQueryOptions(tenantId: string) {
  return queryOptions({
    queryKey: queryKeys.merchant(tenantId),
    enabled: Boolean(tenantId),
    queryFn: () =>
      api.get<MerchantProfileView>(
        `/merchants/${encodeURIComponent(tenantId)}/profile`,
        { actorKind: 'public' as const },
        MerchantProfileViewSchema,
      ),
  });
}
