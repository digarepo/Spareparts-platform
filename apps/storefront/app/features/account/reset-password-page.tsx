import { Link, useSearchParams } from 'react-router';

import { Button } from '@spareparts/ui/components/ui/button';
import { ROUTES } from '../../shell/nav';
import { CustomerResetPasswordForm } from './components/customer-reset-password-form';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';

  if (!token) {
    return (
      <div className="mx-auto flex max-w-sm flex-col items-center gap-3 py-16 text-center">
        <h1 className="text-xl font-semibold text-foreground">Reset link unavailable</h1>
        <p className="text-sm text-muted-foreground">
          This password reset link is missing required information. Request a new link.
        </p>
        <Button asChild className="mt-2 min-h-11 sm:min-h-10">
          <Link to={ROUTES.forgotPassword}>Request a new link</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-sm flex-col gap-4 py-10">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Choose a new password</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          After resetting, sign in again with your new password. Other sessions are signed out.
        </p>
      </div>
      <CustomerResetPasswordForm token={token} />
      <p className="text-center text-sm text-muted-foreground">
        Need a new link?{' '}
        <Link
          to={ROUTES.forgotPassword}
          className="font-medium text-foreground underline underline-offset-4"
        >
          Request one
        </Link>
      </p>
    </div>
  );
}
