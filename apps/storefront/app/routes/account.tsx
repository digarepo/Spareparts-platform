import type { Route } from './+types/account';

import { AccountPage } from '../features/account/account-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta({}: Route.MetaArgs) {
  return [
    { title: 'Account — Spareparts' },
    { name: 'robots', content: 'noindex' },
  ];
}

export default function Account() {
  return <AccountPage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
