import { privateStorefrontMetadata } from '../lib/seo';
import type { Route } from './+types/account';

import { AccountPage } from '../features/account/account-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata(
    'Account',
    'Sign in or continue browsing and checking out as a guest.',
  );
}

export default function Account() {
  return <AccountPage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
