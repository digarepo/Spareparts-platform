import { Link } from 'react-router';

import { ROUTES } from '../../shell/nav';
import { CustomerForgotPasswordForm } from './components/customer-forgot-password-form';

export function ForgotPasswordPage() {
  return (
    <div className="mx-auto flex max-w-sm flex-col gap-4 py-10">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Reset your password</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Enter your account email. If the account exists, we will send a single-use reset link.
        </p>
      </div>
      <CustomerForgotPasswordForm />
      <p className="text-center text-sm text-muted-foreground">
        Remembered your password?{' '}
        <Link
          to={ROUTES.account}
          className="font-medium text-foreground underline underline-offset-4"
        >
          Sign in
        </Link>
      </p>
    </div>
  );
}
