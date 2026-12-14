import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { CheckCircle2, LoaderCircle } from 'lucide-react';

import { Button } from '@spareparts/ui/components/ui/button';
import { FieldError, FieldGroup } from '@spareparts/ui/components/ui/field';

import { ApiError, ContractValidationError } from '../../../lib/api';
import { confirmCustomerEmailVerification } from '../../../lib/auth/customer-auth';
import { useCustomer } from '../../../lib/auth/customer-context';
import { ROUTES } from '../../../shell/nav';

function verifyErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.isUnauthorized || error.isForbidden || error.status === 400) {
      return 'This verification link is invalid or has expired. Sign in to your account and request a new link.';
    }
    if (error.isRateLimited) return 'Too many attempts. Wait a moment and try again.';
    if (error.code === 'NETWORK_ERROR') {
      return 'We could not connect. Check your connection and try again.';
    }
  }
  if (error instanceof ContractValidationError) {
    return 'We could not confirm verification. Please try again.';
  }
  return 'We could not verify your email right now. Try again.';
}

/** Explicit completion action for a verification link. */
export function CustomerVerifyEmailForm({ token }: { token: string }) {
  const { isAuthenticated, setEmailVerificationState } = useCustomer();
  const [pending, setPending] = useState(false);
  const [complete, setComplete] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setErrorMessage(undefined);
    try {
      await confirmCustomerEmailVerification(token);
      if (isAuthenticated) setEmailVerificationState(true);
      setComplete(true);
    } catch (error) {
      setErrorMessage(verifyErrorMessage(error));
    } finally {
      setPending(false);
    }
  }

  if (complete) {
    return (
      <div className="rounded-xl border border-success/50 bg-success/10 p-4 text-center">
        <CheckCircle2 className="mx-auto size-6 text-success" aria-hidden />
        <h2 className="mt-2 text-base font-medium text-foreground">Email verified</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Your email address is confirmed for account recovery and order notices.
        </p>
        <Button asChild className="mt-4 min-h-11 sm:min-h-10">
          <Link to={ROUTES.account}>{isAuthenticated ? 'Continue to account' : 'Sign in'}</Link>
        </Button>
      </div>
    );
  }

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <FieldGroup>
        <p className="text-sm text-muted-foreground">
          Choose Verify email to confirm this address for account recovery and order notices.
        </p>
        {errorMessage ? (
          <FieldError className="text-sm text-destructive">{errorMessage}</FieldError>
        ) : null}
        <Button
          type="submit"
          disabled={pending}
          aria-busy={pending}
          className="min-h-11 sm:min-h-10"
        >
          {pending ? (
            <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />
          ) : null}
          <span>{pending ? 'Verifying email…' : 'Verify email'}</span>
        </Button>
      </FieldGroup>
    </form>
  );
}
