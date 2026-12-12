import { privateStorefrontMetadata } from '../lib/seo';
import type { Route } from './+types/order-detail';

import { OrderDetailPage } from '../features/account/order-detail-page';
import { NotFoundState } from '../shared/components/not-found-state';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata(
    'Order details',
    'Review order items, status, payment outcomes, and fulfillment tracking.',
  );
}

export default function OrderDetail({ params }: Route.ComponentProps) {
  if (!params.orderId) return <NotFoundState title="Order not found" />;
  return <OrderDetailPage orderId={params.orderId} />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
