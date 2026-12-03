import { useParams } from 'react-router';

import { MerchantProfilePage } from '../features/merchant/pages/merchant-profile-page';

export default function MerchantRoute() {
  const { tenantId = '' } = useParams();
  return <MerchantProfilePage tenantId={tenantId} />;
}
