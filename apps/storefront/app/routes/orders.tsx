import type { Route } from './+types/orders';

import { OrdersPage } from '../features/account/orders-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta({}: Route.MetaArgs) {
  return [
    { title: 'Orders — Spareparts' },
    { name: 'robots', content: 'noindex' },
  ];
}

export default function Orders() {
  return <OrdersPage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
