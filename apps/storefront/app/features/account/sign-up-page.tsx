import { Link, useSearchParams } from 'react-router';
import { LoaderCircle } from 'lucide-react';

import { Button } from '@spareparts/ui/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@spareparts/ui/components/ui/card';
import { useCustomer } from '../../lib/auth/customer-context';
import { ROUTES } from '../../shell/nav';
import { safeInternalPath, signInPathFor } from './auth-navigation';
import { CustomerSignUpForm } from './components/customer-sign-up-form';

export function SignUpPage() {
  const { status, isAuthenticated } = useCustomer();
  const [searchParams] = useSearchParams();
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

  if (isAuthenticated) {
    return (
      <div className="mx-auto flex max-w-sm flex-col items-center gap-3 py-16 text-center">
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
        <p
          role="alert"
          className="rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm text-foreground"
        >
          We could not check your session. You can still continue shopping as a guest.
        </p>
      ) : null}

      <Card>
        <CardHeader className="text-center">
          <h1 className="text-xl font-semibold text-foreground">Create your account</h1>
          <CardDescription>
            Keep your order history and checkout details in one place.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CustomerSignUpForm
            next={next}
            footer={
              <p className="text-center text-xs text-muted-foreground">
                Already have an account?{' '}
                <Link
                  to={signInPathFor(nextParam ?? undefined)}
                  className="font-medium text-foreground underline underline-offset-4"
                >
                  Sign in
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
