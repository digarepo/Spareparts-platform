import type { Route } from './+types/checkout';

import { CheckoutPage } from '../features/checkout/checkout-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta({}: Route.MetaArgs) {
  return [
    { title: 'Checkout — Spareparts' },
    { name: 'robots', content: 'noindex' },
  ];
}

export default function Checkout() {
  return <CheckoutPage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
