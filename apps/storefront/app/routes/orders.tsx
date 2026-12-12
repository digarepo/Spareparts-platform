import { privateStorefrontMetadata } from '../lib/seo';
import type { Route } from './+types/orders';

import { OrdersPage } from '../features/account/orders-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata('Orders', 'Review your customer order history.');
}

export default function Orders() {
  return <OrdersPage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
