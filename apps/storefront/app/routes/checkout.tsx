import { privateStorefrontMetadata } from '../lib/seo';
import type { Route } from './+types/checkout';

import { CheckoutPage } from '../features/checkout/checkout-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata(
    'Checkout',
    'Complete contact, shipping, review, and payment steps as a guest or signed-in customer.',
  );
}

export default function Checkout() {
  return <CheckoutPage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
