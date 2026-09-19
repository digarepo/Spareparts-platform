import { useSearchParams } from 'react-router';
import type { Route } from './+types/checkout-success';

import { CheckoutSuccessPage } from '../features/checkout/checkout-success-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta({}: Route.MetaArgs) {
  return [
    { title: 'Order placed — Spareparts' },
    { name: 'robots', content: 'noindex' },
  ];
}

export default function CheckoutSuccess() {
  const [params] = useSearchParams();
  return <CheckoutSuccessPage orderId={params.get('order') ?? undefined} />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
