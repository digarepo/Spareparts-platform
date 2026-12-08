import { Link } from 'react-router';
import { LoaderCircle } from 'lucide-react';

import { Button } from '@spareparts/ui/components/ui/button';
import type { CustomerAuthStatus } from '../../../lib/auth/customer-context';
import { signInPathFor } from '../auth-navigation';

export function AccountAccessState({
  status,
  next,
  title,
  body,
}: {
  status: CustomerAuthStatus;
  next: string;
  title: string;
  body: string;
}) {
  if (status === 'loading') {
    return (
      <div className="mx-auto flex max-w-sm flex-col items-center gap-3 py-16 text-center">
        <LoaderCircle aria-hidden className="size-5 animate-spin motion-reduce:animate-none" />
        <p className="text-sm text-muted-foreground">Checking your session…</p>
      </div>
    );
  }

  if (status === 'unavailable') {
    return (
      <div className="mx-auto flex max-w-sm flex-col gap-3 py-16 text-center">
        <h1 className="text-xl font-semibold text-foreground">We could not check your session</h1>
        <p className="text-sm text-muted-foreground">
          You can continue shopping as a guest, or return to the account page to try again.
        </p>
        <Button asChild className="mx-auto mt-2 min-h-11 sm:min-h-10">
          <Link to={signInPathFor(next)}>Check sign-in</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-sm flex-col gap-3 py-16 text-center">
      <h1 className="text-xl font-semibold text-foreground">{title}</h1>
      <p className="text-sm text-muted-foreground">{body}</p>
      <Button asChild className="mx-auto mt-2 min-h-11 sm:min-h-10">
        <Link to={signInPathFor(next)}>Sign in</Link>
      </Button>
    </div>
  );
}
