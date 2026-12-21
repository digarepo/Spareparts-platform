import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { LoaderCircle } from 'lucide-react';

import { Button } from '@spareparts/ui';
import { Card, CardContent, CardDescription, CardHeader } from '@spareparts/ui/components/ui/card';
import { useCustomer } from '../../lib/auth/customer-context';
import { ROUTES } from '../../shell/nav';
import { safeInternalPath, signUpPathFor } from './auth-navigation';
import { CustomerSignInForm } from './components/customer-sign-in-form';

/**
 * Dedicated customer sign-in (STOREUI12-100).
 *
 * @remarks
 * Renders inside the focused auth shell, outside the storefront navigation:
 * authentication is a single-task page. Guests remain first-class; the page
 * always offers the guest path back to the cart.
 */
export function SignInPage() {
  const { status, isAuthenticated, retryAuthResolution } = useCustomer();
  const [searchParams] = useSearchParams();
  const [retrying, setRetrying] = useState(false);
  const nextParam = searchParams.get('next');
  const next = safeInternalPath(nextParam);

  if (status === 'loading') {
    return (
      <div className="mx-auto flex max-w-sm flex-1 flex-col items-center justify-center gap-3 px-4 py-16 text-center">
        <LoaderCircle aria-hidden className="size-5 animate-spin motion-reduce:animate-none" />
        <p className="text-sm text-muted-foreground">Checking your session…</p>
      </div>
    );
  }

  if (isAuthenticated) {
    return (
      <div className="mx-auto flex max-w-sm flex-1 flex-col items-center justify-center gap-3 px-4 py-16 text-center">
        <h1 className="text-xl font-semibold text-foreground">You are already signed in</h1>
        <p className="text-sm text-muted-foreground">Your customer account is ready to use.</p>
        <Button asChild className="mt-2 min-h-11 sm:min-h-10">
          <Link to={next}>Continue</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 py-10">
      {status === 'unavailable' ? (
        <div role="alert" className="rounded-lg border border-warning/50 bg-warning/10 p-3">
          <p className="text-sm text-foreground">
            We could not check your session. You can continue shopping as a guest.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="text-sm mt-3"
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

      <Card>
        <CardHeader className="text-center">
          <h1 className="text-xl font-semibold text-foreground">Sign in</h1>
          <CardDescription>
            Track orders and check out faster with saved details. Items already in your cart are
            kept when you sign in.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CustomerSignInForm
            next={next}
            forgotPasswordTo={ROUTES.forgotPassword}
            footer={
              <p className="text-center text-xs text-muted-foreground">
                New to LeMekina?{' '}
                <Link
                  to={signUpPathFor(nextParam ?? undefined)}
                  className="font-medium text-foreground underline underline-offset-4"
                >
                  Create an account
                </Link>
              </p>
            }
          />
        </CardContent>
      </Card>

      <p className="text-center text-xs text-muted-foreground">
        An account is optional.{' '}
        <Link to={ROUTES.cart} className="font-medium text-foreground underline underline-offset-4">
          Continue to your cart as a guest
        </Link>
      </p>
    </div>
  );
}
