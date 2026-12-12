import { privateStorefrontMetadata } from '../lib/seo';
import type { Route } from './+types/account-reset-password';

import { ResetPasswordPage } from '../features/account/reset-password-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata('Choose a new password', 'Complete a customer password reset.');
}

export default function AccountResetPassword() {
  return <ResetPasswordPage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
