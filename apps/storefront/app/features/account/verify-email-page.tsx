import { Link, useSearchParams } from 'react-router';

import { Button } from '@spareparts/ui/components/ui/button';
import { ROUTES } from '../../shell/nav';
import { CustomerVerifyEmailForm } from './components/customer-verify-email-form';

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';

  if (!token) {
    return (
      <div className="mx-auto flex max-w-sm flex-col items-center gap-3 py-16 text-center">
        <h1 className="text-xl font-semibold text-foreground">Verification link unavailable</h1>
        <p className="text-sm text-muted-foreground">
          This email verification link is missing required information. Sign in to your account and
          request a new link.
        </p>
        <Button asChild className="mt-2 min-h-11 sm:min-h-10">
          <Link to={ROUTES.account}>Go to account</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-sm flex-col gap-4 py-10">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Verify your email</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Confirming your address helps keep account recovery and order notices reliable.
        </p>
      </div>
      <CustomerVerifyEmailForm token={token} />
      <p className="text-center text-sm text-muted-foreground">
        Need a new link? Sign in and use the verification notice in your account.
      </p>
    </div>
  );
}
