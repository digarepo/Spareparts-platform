import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Bell, ChevronRight, LoaderCircle, MapPin, PackageSearch, UserRound } from 'lucide-react';

import { Button } from '@spareparts/ui';
import { useCustomer } from '../../lib/auth/customer-context';
import { ROUTES } from '../../shell/nav';
import { safeInternalPath, signUpPathFor } from './auth-navigation';
import { CustomerEmailVerificationNotice } from './components/customer-email-verification-notice';
import { CustomerSignInForm } from './components/customer-sign-in-form';

/**
 * Account entry (STOREUI12-100): optional sign-in.
 *
 * @remarks
 * Guests are never forced to authenticate — this page offers account
 * benefits only. Checkout remains available without it.
 */
export function AccountPage() {
  const { status, isAuthenticated, session, signOut, retryAuthResolution } = useCustomer();
  const [searchParams] = useSearchParams();
  const [signingOut, setSigningOut] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const nextParam = searchParams.get('next');
  const next = safeInternalPath(nextParam);

  if (status === 'loading') {
    return (
      <div className="mx-auto flex max-w-sm flex-col items-center gap-3 py-16 text-center">
        <LoaderCircle aria-hidden className="size-5 animate-spin motion-reduce:animate-none" />
        <p className="text-sm text-muted-foreground">Checking your session…</p>
      </div>
    );
  }

  if (isAuthenticated && session) {
    return (
      <div className="mx-auto flex max-w-md flex-col gap-4 py-10">
        <h1 className="text-xl font-semibold text-foreground">Account</h1>
        <p className="text-sm text-muted-foreground">
          Signed in{session.label ? ` as ${session.label}` : ''}.
        </p>
        <CustomerEmailVerificationNotice />
        <nav className="flex flex-col gap-2" aria-label="Account sections">
          {[
            {
              to: ROUTES.orders,
              icon: PackageSearch,
              title: 'Order history',
              body: 'Track order status, seller fulfillment, and payment recovery.',
            },
            {
              to: ROUTES.profile,
              icon: UserRound,
              title: 'Profile',
              body: 'Manage the contact details used to speed up checkout.',
            },
            {
              to: ROUTES.addresses,
              icon: MapPin,
              title: 'Addresses',
              body: 'Save delivery addresses and choose your default.',
            },
            {
              to: ROUTES.notifications,
              icon: Bell,
              title: 'Notifications',
              body: 'Order updates and account notices when delivery is available.',
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.to}
                to={item.to}
                className="flex min-h-16 items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Icon className="size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-foreground">{item.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{item.body}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            );
          })}
        </nav>
        <Button
          type="button"
          variant="outline"
          className="w-fit"
          disabled={signingOut}
          aria-busy={signingOut}
          onClick={() => {
            if (signingOut) return;
            setSigningOut(true);
            void signOut().finally(() => setSigningOut(false));
          }}
        >
          {signingOut ? 'Signing out…' : 'Sign out'}
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-sm flex-col gap-4 py-10">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Sign in</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Optional: you can browse and check out as a guest. An account keeps your order history and
          details.
        </p>
      </div>

      {status === 'unavailable' ? (
        <div role="alert" className="rounded-lg border border-warning/50 bg-warning/10 p-3">
          <p className="text-sm text-foreground">
            We could not check your session. You can continue shopping as a guest.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-3"
            disabled={retrying}
            onClick={() => {
              if (retrying) return;
              setRetrying(true);
              void retryAuthResolution().finally(() => setRetrying(false));
            }}
          >
            {retrying ? 'Checking…' : 'Try again'}
          </Button>
        </div>
      ) : null}

      {searchParams.get('reset') === 'success' ? (
        <p
          role="status"
          className="rounded-lg border border-success/50 bg-success/10 p-3 text-sm text-foreground"
        >
          Your password was reset. Sign in with your new password.
        </p>
      ) : null}

      <CustomerSignInForm next={next} />

      <div className="flex flex-col gap-2 text-center text-sm text-muted-foreground">
        <p>
          <Link
            to={ROUTES.forgotPassword}
            className="font-medium text-foreground underline underline-offset-4"
          >
            Forgot your password?
          </Link>
        </p>
        <p>
          New here?{' '}
          <Link
            to={signUpPathFor(nextParam ?? undefined)}
            className="font-medium text-foreground underline underline-offset-4"
          >
            Create an account
          </Link>
        </p>
        <p>
          Shopping as a guest?{' '}
          <Link
            to={ROUTES.cart}
            className="font-medium text-foreground underline underline-offset-4"
          >
            Continue to your cart
          </Link>
        </p>
      </div>
    </div>
  );
}
