import type { Route } from './+types/checkout-failure';

import { CheckoutFailurePage } from '../features/checkout/checkout-failure-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta({}: Route.MetaArgs) {
  return [
    { title: 'Checkout failed — Spareparts' },
    { name: 'robots', content: 'noindex' },
  ];
}

export default function CheckoutFailure() {
  return <CheckoutFailurePage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
