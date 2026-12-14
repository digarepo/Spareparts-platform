import { privateStorefrontMetadata } from '../lib/seo';
import type { Route } from './+types/account-profile';

import { ProfilePage } from '../features/account/profile-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata('Profile', 'Manage customer contact details used for checkout.');
}

export default function AccountProfile() {
  return <ProfilePage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
