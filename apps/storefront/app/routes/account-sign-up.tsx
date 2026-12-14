import { privateStorefrontMetadata } from '../lib/seo';
import type { Route } from './+types/account-sign-up';

import { SignUpPage } from '../features/account/sign-up-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata(
    'Create account',
    'Create an optional customer account while keeping guest checkout available.',
  );
}

export default function AccountSignUp() {
  return <SignUpPage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
