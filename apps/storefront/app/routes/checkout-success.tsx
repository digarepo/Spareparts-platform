import { useSearchParams } from 'react-router';
import { privateStorefrontMetadata } from '../lib/seo';
import type { Route } from './+types/checkout-success';

import { CheckoutSuccessPage } from '../features/checkout/checkout-success-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata(
    'Order placed',
    'Review order confirmation details and next steps.',
  );
}

export default function CheckoutSuccess() {
  const [params] = useSearchParams();
  const orderIds = (params.get('orders') ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return (
    <CheckoutSuccessPage
      orderId={params.get('order') ?? undefined}
      orderIds={orderIds}
      paymentRequired={params.get('payment') === '1'}
    />
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
