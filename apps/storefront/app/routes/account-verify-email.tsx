import { privateStorefrontMetadata } from '../lib/seo';
import type { Route } from './+types/account-verify-email';

import { VerifyEmailPage } from '../features/account/verify-email-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata('Verify email', 'Complete customer email verification.');
}

export default function AccountVerifyEmail() {
  return <VerifyEmailPage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
