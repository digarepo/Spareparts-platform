import { useId, useRef, useState, type FormEvent } from 'react';
import { LoaderCircle } from 'lucide-react';
import { z } from 'zod';

import { Button } from '@spareparts/ui/components/ui/button';
import { Input } from '@spareparts/ui/components/ui/input';
import { Field, FieldError, FieldGroup, FieldLabel } from '@spareparts/ui/components/ui/field';

import { ApiError, ContractValidationError } from '../../../lib/api';
import { requestCustomerPasswordReset } from '../../../lib/auth/customer-auth';

const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')),
});

function requestErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.isRateLimited) return 'Too many attempts. Wait a moment and try again.';
    if (error.code === 'NETWORK_ERROR') {
      return 'We could not connect. Check your connection and try again.';
    }
  }
  if (error instanceof ContractValidationError) {
    return 'We could not complete the request. Please try again.';
  }
  return 'We could not send the reset link right now. Try again.';
}

export function CustomerForgotPasswordForm() {
  const formId = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string>();
  const [errorMessage, setErrorMessage] = useState<string>();
  const [submittedEmail, setSubmittedEmail] = useState<string>();
  const [pending, setPending] = useState(false);
  const emailErrorId = `${formId}-email-error`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      const errors = z.flattenError(parsed.error).fieldErrors;
      setFieldError(errors.email?.[0]);
      emailRef.current?.focus();
      return;
    }

    setFieldError(undefined);
    setErrorMessage(undefined);
    setPending(true);
    try {
      await requestCustomerPasswordReset(parsed.data.email);
      setSubmittedEmail(parsed.data.email);
    } catch (error) {
      setErrorMessage(requestErrorMessage(error));
    } finally {
      setPending(false);
    }
  }

  if (submittedEmail) {
    return (
      <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <h2 className="text-base font-semibold text-foreground">Check your email</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          If an account exists for {submittedEmail}, we sent a password reset link. The link works
          once and expires in 1 hour.
        </p>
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
        <Field data-invalid={Boolean(fieldError)}>
          <FieldLabel htmlFor={`${formId}-email`}>Email</FieldLabel>
          <Input
            ref={emailRef}
            id={`${formId}-email`}
            className="min-h-11 sm:min-h-9"
            type="email"
            spellCheck={false}
            autoComplete="email"
            inputMode="email"
            aria-invalid={Boolean(fieldError)}
            aria-describedby={fieldError ? emailErrorId : undefined}
            disabled={pending}
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              if (fieldError) setFieldError(undefined);
            }}
          />
          {fieldError ? (
            <FieldError id={emailErrorId} className="text-xs text-destructive">
              {fieldError}
            </FieldError>
          ) : null}
        </Field>

        {errorMessage ? (
          <FieldError className="text-sm text-destructive">{errorMessage}</FieldError>
        ) : null}

        <Button
          type="submit"
          disabled={pending}
          aria-busy={pending}
          className="mt-1 min-h-11 sm:min-h-10"
        >
          {pending ? (
            <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />
          ) : null}
          <span>{pending ? 'Sending link…' : 'Send reset link'}</span>
        </Button>
      </FieldGroup>
    </form>
  );
}
