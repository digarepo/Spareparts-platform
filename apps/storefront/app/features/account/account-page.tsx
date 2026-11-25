import { useState } from 'react';
import { Link, useNavigate } from 'react-router';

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
        <nav className="flex flex-col gap-2">
          <Link
            to={ROUTES.orders}
            className="rounded-md border border-border bg-card px-4 py-3 text-sm text-foreground hover:bg-accent"
          >
            Order history
          </Link>
          <Link
            to={ROUTES.notifications}
            className="rounded-md border border-border bg-card px-4 py-3 text-sm text-foreground hover:bg-accent"
          >
            Notifications
          </Link>
        </nav>
        <Button
          type="button"
          variant="outline"
          className="w-fit"
          onClick={signOut}
        >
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
          Optional — you can browse and check out as a guest. An account keeps
          your order history and details.
        </p>
      </div>

      <form
        className="flex flex-col gap-3"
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
        <Button type="submit" disabled={submitting} className="mt-1 h-10">
          {submitting ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
    </div>
  );
}
