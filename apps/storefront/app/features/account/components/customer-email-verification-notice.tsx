import { useEffect, useState } from 'react';
import { LoaderCircle, MailCheck } from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Button } from '@spareparts/ui/components/ui/button';

import { ApiError, ContractValidationError } from '../../../lib/api';
import { resendCustomerEmailVerification } from '../../../lib/auth/customer-auth';
import { useCustomer } from '../../../lib/auth/customer-context';

function resendErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.isRateLimited) return 'Too many attempts. Wait a moment and try again.';
    if (error.isUnauthorized || error.isForbidden) {
      return 'Your session needs to be refreshed. Sign in again and retry.';
    }
    if (error.code === 'NETWORK_ERROR') {
      return 'We could not connect. Check your connection and try again.';
    }
  }
  if (error instanceof ContractValidationError) {
    return 'We could not confirm the resend response. Please try again.';
  }
  return 'We could not send a verification email right now. Try again.';
}

/** Pending verification notice and authenticated resend action for the account area. */
export function CustomerEmailVerificationNotice() {
  const { session, setEmailVerificationState, retryAuthResolution } = useCustomer();
  const [pending, setPending] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>();
  const [errorMessage, setErrorMessage] = useState<string>();

  useEffect(() => {
    if (session?.emailVerified !== false || typeof window === 'undefined') return;
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void retryAuthResolution();
    };
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [session?.emailVerified, retryAuthResolution]);

  if (!session || session.emailVerified !== false) return null;

  async function resend() {
    if (pending) return;
    setPending(true);
    setStatusMessage(undefined);
    setErrorMessage(undefined);
    try {
      const result = await resendCustomerEmailVerification();
      if (result.emailVerified) {
        setEmailVerificationState(true);
        setStatusMessage('Your email is already verified.');
      } else {
        setStatusMessage('A new verification link was sent. It expires in 24 hours.');
      }
    } catch (error) {
      setErrorMessage(resendErrorMessage(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      aria-labelledby="email-verification-title"
      className="rounded-xl border border-warning/50 bg-warning/10 p-4"
    >
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-background text-warning">
          <MailCheck className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="email-verification-title" className="text-sm font-medium text-foreground">
              Verify your email
            </h2>
            <Badge variant="warning">Pending</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            We sent a verification link to your email address. Verification keeps account recovery
            and order notices reliable. You can continue shopping while it is pending.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="text-sm mt-3 min-h-11 sm:min-h-9"
            disabled={pending}
            aria-busy={pending}
            onClick={() => void resend()}
          >
            {pending ? (
              <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />
            ) : null}
            <span>{pending ? 'Sending link…' : 'Resend verification email'}</span>
          </Button>
          {statusMessage ? (
            <p role="status" className="mt-2 text-sm text-foreground">
              {statusMessage}
            </p>
          ) : null}
          {errorMessage ? (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {errorMessage}
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
