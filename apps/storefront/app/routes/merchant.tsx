import { useParams } from 'react-router';
import type { Route } from './+types/merchant';

import { privateStorefrontMetadata } from '../lib/seo';

import { MerchantProfilePage } from '../features/merchant/pages/merchant-profile-page';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata(
    'Merchant profile',
    'Review a marketplace merchant profile and published parts.',
  );
}

export default function MerchantRoute() {
  const { tenantId = '' } = useParams();
  return <MerchantProfilePage tenantId={tenantId} />;
}
