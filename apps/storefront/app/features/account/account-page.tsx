import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Bell, ChevronRight, PackageSearch } from 'lucide-react';

import { Button, Input, Label } from '@spareparts/ui';
import { ApiError } from '../../lib/api';
import { useCustomer } from '../../lib/auth/customer-context';
import { ROUTES } from '../../shell/nav';

/**
 * Account entry (STOREUI12-100): optional sign-in.
 *
 * @remarks
 * Guests are never forced to authenticate — this page offers account
 * benefits only. Checkout remains available without it.
 */
export function AccountPage() {
  const { isAuthenticated, session, signIn, signOut } = useCustomer();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (isAuthenticated && session) {
    return (
      <div className="mx-auto flex max-w-md flex-col gap-4 py-10">
        <h1 className="text-xl font-semibold text-foreground">Account</h1>
        <p className="text-sm text-muted-foreground">
          Signed in{session.label ? ` as ${session.label}` : ''}.
        </p>
        <nav className="flex flex-col gap-2" aria-label="Account sections">
          {[
            {
              to: ROUTES.orders,
              icon: PackageSearch,
              title: 'Order history',
              body: 'Track order status, seller fulfillment, and payment recovery.',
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
        <Button type="button" variant="outline" className="w-fit" onClick={signOut}>
          Sign out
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

      <form
        className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setSubmitting(true);
          setError(null);
          try {
            await signIn(email, password);
            await navigate(ROUTES.orders);
          } catch (err) {
            setError(
              err instanceof ApiError && err.isUnauthorized
                ? 'Wrong email or password.'
                : 'Could not sign you in right now.',
            );
            setSubmitting(false);
          }
        }}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            className="min-h-11 sm:min-h-9"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            className="min-h-11 sm:min-h-9"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={submitting} className="mt-1 min-h-11 sm:min-h-10">
          {submitting ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
      <p className="text-center text-sm text-muted-foreground">
        Shopping as a guest?{' '}
        <Link to={ROUTES.cart} className="font-medium text-foreground underline underline-offset-4">
          Continue to your cart
        </Link>
      </p>
    </div>
  );
}
