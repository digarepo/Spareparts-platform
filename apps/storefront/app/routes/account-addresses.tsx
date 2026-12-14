import { privateStorefrontMetadata } from '../lib/seo';
import type { Route } from './+types/account-addresses';

import { AddressesPage } from '../features/account/addresses-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata('Addresses', 'Manage saved customer delivery addresses.');
}

export default function AccountAddresses() {
  return <AddressesPage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
