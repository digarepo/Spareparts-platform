import { privateStorefrontMetadata } from '../lib/seo';
import type { Route } from './+types/cart';

import { CartPage } from '../features/cart/cart-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata(
    'Cart',
    'Review cart items grouped by seller and reconcile any price or availability changes.',
  );
}

export default function Cart() {
  return <CartPage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
