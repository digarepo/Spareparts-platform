/**
 * Defines the dedicated `sign-in` route for store staff authentication.
 *
 * @remarks
 * - **Scope:** merchant-dashboard authentication entry point.
 * - **Authority:** backend-resolved platform auth state and the IAM login boundary.
 * - **Invariants:** the route renders outside the administrative shell — no sidebar, header, or footer chrome — and authenticated identities are redirected away immediately.
 */

import { LockKeyhole } from 'lucide-react';
import { Link, Navigate, useSearchParams } from 'react-router';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@spareparts/ui/components/ui/card';

import type { Route } from './+types/sign-in';

import { MerchantSignInForm } from '../components/states/merchant-sign-in-form';
import { MerchantButton } from '@/components/page/merchant-button';
import {
  ADMIN_DEV_PREVIEW_ACCESS_TOKEN,
  isAdminAuthPreviewEnabled,
  storeAuthTokens,
  useMerchantAuth,
} from '../lib/auth';

/**
 * Provides conservative document metadata for the `sign-in` route.
 *
 * @param _ - React Router metadata arguments, currently unused by this static metadata.
 * @returns Static sign-in title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return [
    { title: 'Sign in · Spareparts merchant' },
    { name: 'description', content: 'Store staff sign-in for Spareparts merchants.' },
  ];
}

/**
 * Normalizes the `returnTo` search parameter into a safe in-app path.
 *
 * @param value - Raw `returnTo` search parameter.
 * @returns A bounded same-origin path, defaulting to the admin index.
 */
function safeReturnTo(value: string | null): string {
  const cleaned = value?.trim().slice(0, 500) ?? '';
  return cleaned.startsWith('/') && !cleaned.startsWith('//') ? cleaned : '/';
}

/**
 * Renders the centered, chrome-free store staff sign-in card.
 *
 * @returns The sign-in surface, or a redirect once platform authentication resolves.
 */
export default function SignInRoute() {
  const { state, refreshAuth } = useMerchantAuth();
  const [searchParams] = useSearchParams();
  const returnTo = safeReturnTo(searchParams.get('returnTo'));

  if (state.status === 'authenticated') {
    return <Navigate to={returnTo} replace />;
  }

  const developmentAction = isAdminAuthPreviewEnabled() ? (
    <MerchantButton
      className="w-full px-4 whitespace-normal"
      onClick={() => {
        storeAuthTokens({ accessToken: ADMIN_DEV_PREVIEW_ACCESS_TOKEN });
        void refreshAuth();
      }}
      type="button"
      variant="outline"
    >
      Preview UI with mock access
    </MerchantButton>
  ) : undefined;

  return (
    <main className="flex min-h-svh w-full items-center justify-center bg-muted/40 px-4 py-10">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex size-10 items-center justify-center rounded-xl border bg-card shadow-xs">
            <LockKeyhole aria-hidden="true" className="size-5" />
          </div>
          <h1 className="text-lg font-semibold tracking-tight">Merchant dashboard</h1>
          <p className="text-xs text-muted-foreground">Spareparts</p>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Sign in</CardTitle>
            <CardDescription>Use your staff account to continue.</CardDescription>
          </CardHeader>
          <CardContent>
            <MerchantSignInForm developmentAction={developmentAction} />
          </CardContent>
        </Card>
        <p className="text-center text-xs leading-5 text-muted-foreground">
          Store staff only. Sign-in activity is recorded for security.
        </p>
        <p className="text-center text-xs leading-5 text-muted-foreground">
          New merchant?{' '}
          <Link
            to="/register"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Register your store
          </Link>
        </p>
      </div>
    </main>
  );
}
