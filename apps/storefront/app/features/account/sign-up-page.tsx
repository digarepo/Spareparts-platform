import { Link, useSearchParams } from 'react-router';
import { LoaderCircle } from 'lucide-react';

import { Button } from '@spareparts/ui/components/ui/button';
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
    <div className="mx-auto flex max-w-sm flex-col gap-4 py-10">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Create your account</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Keep order history and checkout details. Guest checkout remains available.
        </p>
      </div>

      {status === 'unavailable' ? (
        <p
          role="alert"
          className="rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm text-foreground"
        >
          We could not check your session. You can still continue shopping as a guest.
        </p>
      ) : null}

      <CustomerSignUpForm next={next} />

      <div className="flex flex-col gap-2 text-center text-sm text-muted-foreground">
        <p>
          Already have an account?{' '}
          <Link
            to={signInPathFor(nextParam ?? undefined)}
            className="font-medium text-foreground underline underline-offset-4"
          >
            Sign in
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
