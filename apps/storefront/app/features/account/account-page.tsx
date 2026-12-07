import { useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { Bell, ChevronRight, LoaderCircle, MapPin, PackageSearch, UserRound } from 'lucide-react';

import { Button } from '@spareparts/ui/components/ui/button';
import { useCustomer } from '../../lib/auth/customer-context';
import { ROUTES } from '../../shell/nav';
import { safeInternalPath, signInPathFor } from './auth-navigation';
import { CustomerEmailVerificationNotice } from './components/customer-email-verification-notice';

/**
 * Account entry (STOREUI12-100): optional sign-in.
 *
 * @remarks
 * Guests are never forced to authenticate — this page offers account
 * benefits only. Checkout remains available without it.
 */
export function AccountPage() {
  const { status, isAuthenticated, session, signOut } = useCustomer();
  const [searchParams] = useSearchParams();
  const [signingOut, setSigningOut] = useState(false);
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

  // Account management lives inside the storefront shell; authentication is
  // a single-task page in the focused auth shell. Unauthenticated visitors
  // are forwarded with their intended destination preserved.
  return <Navigate to={signInPathFor(nextParam ?? undefined)} replace />;
}
