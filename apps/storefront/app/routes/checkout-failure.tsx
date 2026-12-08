import { useSearchParams } from 'react-router';
import { privateStorefrontMetadata } from '../lib/seo';
import type { Route } from './+types/checkout-failure';

import { CheckoutFailurePage } from '../features/checkout/checkout-failure-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata(
    'Checkout payment failed',
    'Review a failed payment attempt and choose a safe recovery action.',
  );
}

export default function CheckoutFailure() {
  const [params] = useSearchParams();
  const orderIds = (params.get('orders') ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return (
    <CheckoutFailurePage orderIds={orderIds} paymentRequired={params.get('payment') === '1'} />
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
