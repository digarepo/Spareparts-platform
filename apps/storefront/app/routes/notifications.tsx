import { privateStorefrontMetadata } from '../lib/seo';
import type { Route } from './+types/notifications';

import { NotificationsPage } from '../features/account/notifications-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata(
    'Notifications',
    'Review informational customer notification history.',
  );
}

export default function Notifications() {
  return <NotificationsPage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
