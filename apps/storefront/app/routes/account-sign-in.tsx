import { privateStorefrontMetadata } from '../lib/seo';
import type { Route } from './+types/account-sign-in';

import { SignInPage } from '../features/account/sign-in-page';
import { RouteErrorBoundary } from '../shared/components/route-error-boundary';

export function meta(_: Route.MetaArgs) {
  return privateStorefrontMetadata(
    'Sign in',
    'Sign in or continue browsing and checking out as a guest.',
  );
}

export default function AccountSignIn() {
  return <SignInPage />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} />;
}
