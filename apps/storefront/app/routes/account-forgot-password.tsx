import { privateStorefrontMetadata } from '../lib/seo';
import type { Route } from './+types/account-forgot-password';

import { ForgotPasswordPage } from '../features/account/forgot-password-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata('Reset password', 'Request a customer password reset link.');
}

export default function AccountForgotPassword() {
  return <ForgotPasswordPage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
