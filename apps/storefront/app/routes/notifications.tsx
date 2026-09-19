import type { Route } from './+types/notifications';

import { NotificationsPage } from '../features/account/notifications-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta({}: Route.MetaArgs) {
  return [
    { title: 'Notifications — Spareparts' },
    { name: 'robots', content: 'noindex' },
  ];
}

export default function Notifications() {
  return <NotificationsPage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
