import type { Route } from './+types/cart';

import { CartPage } from '../features/cart/cart-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta({}: Route.MetaArgs) {
  return [
    { title: 'Cart — Spareparts' },
    { name: 'robots', content: 'noindex' },
  ];
}

export default function Cart() {
  return <CartPage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
