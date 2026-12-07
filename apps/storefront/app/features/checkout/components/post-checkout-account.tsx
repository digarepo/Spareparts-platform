import { useId, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { LoaderCircle, MailCheck } from 'lucide-react';
import { z } from 'zod';

import { Button } from '@spareparts/ui/components/ui/button';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';

import { ApiError, ContractValidationError } from '../../../lib/api';
import { useCustomer } from '../../../lib/auth/customer-context';
import { readGuestCheckoutContinuity } from '../../../lib/customer/guest-order-continuity';
import { ROUTES } from '../../../shell/nav';
import { signInPathFor } from '../../account/auth-navigation';

const accountSchema = z
  .object({
    email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')),
    password: z.string().min(8, 'Use at least 8 characters.').max(128),
    confirmPassword: z.string().min(1, 'Confirm your password.'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match.',
  });

function signUpErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.isRateLimited) return 'Too many attempts. Wait a moment and try again.';
    if (error.code === 'NETWORK_ERROR') {
      return 'We could not connect. Check your connection and try again.';
    }
    if (error.status === 400 || error.status === 401 || error.status === 409) {
      return 'We could not create an account with those details. If you already have an account, try signing in below.';
    }
  }
  if (error instanceof ContractValidationError) {
    return 'We could not complete registration. Please try again.';
  }
  return 'We could not create your account right now. Your order is already placed and safe. Try again later.';
}

/**
 * Explains, truthfully, what email verification does for guest orders.
 *
 * @remarks
 * The backend only links a guest order when the verified account email
 * matches the checkout contact email and the guest possession token for
 * this browser is still valid. Copy must stay conditional: verification
 * enables linking, it does not by itself transfer anything.
 */
function VerificationNextStep({ email, checkoutEmail }: { email: string; checkoutEmail: string }) {
  const sameEmail = email.trim().toLowerCase() === checkoutEmail.trim().toLowerCase();
  return (
    <section
      aria-labelledby="post-checkout-verify-title"
      className="flex w-full flex-col gap-3 rounded-xl border border-border bg-card p-4 text-left sm:p-5"
    >
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <MailCheck className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="post-checkout-verify-title" className="text-sm font-medium text-foreground">
            Verify your email next
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            We sent a verification link to {email}. After you verify it, orders placed as a guest on
            this browser with the same email address can be added to your account.
          </p>
          {!sameEmail && checkoutEmail ? (
            <p className="mt-2 text-sm text-muted-foreground">
              This order used {checkoutEmail} at checkout. Orders placed with a different email
              cannot be added to this account.
            </p>
          ) : null}
          <Button asChild variant="outline" className="text-sm mt-3 min-h-11 sm:min-h-9" size="sm">
            <Link to={ROUTES.account}>Go to your account</Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

/**
 * Optional post-checkout account creation for guests.
 *
 * @remarks
 * - Never blocking: the order is already placed, the copy says so, and the
 *   panel is a plain offer. Guest checkout remains fully available.
 * - Never implies order ownership transferred: until the backend claim
 *   succeeds (verified email matching the checkout contact email plus the
 *   guest possession token), copy only says orders "can be added".
 * - Prefills the checkout contact email remembered in this browser tab.
 */
export function PostCheckoutAccountPanel() {
  const { status, isAuthenticated, session, signUp } = useCustomer();
  const [continuity] = useState(() => readGuestCheckoutContinuity());
  const [createdEmail, setCreatedEmail] = useState<string | null>(null);

  const formId = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmPasswordRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState(() => readGuestCheckoutContinuity()?.email ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{
    email?: string;
    password?: string;
    confirmPassword?: string;
  }>({});
  const [errorMessage, setErrorMessage] = useState<string>();
  const [pending, setPending] = useState(false);

  const emailErrorId = `${formId}-email-error`;
  const passwordHintId = `${formId}-password-hint`;
  const passwordErrorId = `${formId}-password-error`;
  const confirmPasswordErrorId = `${formId}-confirm-password-error`;

  // Nothing to offer: no guest checkout happened on this browser tab.
  if (!continuity) return null;

  if (createdEmail) {
    return <VerificationNextStep email={createdEmail} checkoutEmail={continuity.email} />;
  }

  if (isAuthenticated && session) {
    // A signed-in customer with a verified email is already covered by the
    // automatic claim attempt; nothing to show. With an unverified email the
    // backend will fail closed, so explain the requirement honestly.
    if (session.emailVerified === true) return null;
    return (
      <VerificationNextStep
        email={session.label ?? continuity.email}
        checkoutEmail={continuity.email}
      />
    );
  }

  if (status === 'loading') return null;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const parsed = accountSchema.safeParse({ email, password, confirmPassword });
    if (!parsed.success) {
      const errors = z.flattenError(parsed.error).fieldErrors;
      setFieldErrors({
        email: errors.email?.[0],
        password: errors.password?.[0],
        confirmPassword: errors.confirmPassword?.[0],
      });
      (errors.email
        ? emailRef
        : errors.password
          ? passwordRef
          : confirmPasswordRef
      ).current?.focus();
      return;
    }

    setFieldErrors({});
    setErrorMessage(undefined);
    setPending(true);
    try {
      await signUp(parsed.data.email, parsed.data.password);
      setCreatedEmail(parsed.data.email);
    } catch (error) {
      setErrorMessage(signUpErrorMessage(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      aria-labelledby="post-checkout-account-title"
      className="flex w-full flex-col gap-3 rounded-xl border border-border bg-card p-4 text-left sm:p-5"
    >
      <div>
        <h2 id="post-checkout-account-title" className="text-sm font-medium text-foreground">
          Create an account to keep track of this order
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Your order is already placed either way. After you verify your email, orders placed as a
          guest on this browser with the same email address can be added to your account.
        </p>
      </div>

      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-3">
        <FieldGroup>
          <Field data-invalid={Boolean(fieldErrors.email)}>
            <FieldLabel htmlFor={`${formId}-email`}>Email</FieldLabel>
            <Input
              ref={emailRef}
              id={`${formId}-email`}
              className="min-h-11 sm:min-h-9"
              type="email"
              spellCheck={false}
              autoComplete="email"
              inputMode="email"
              aria-invalid={Boolean(fieldErrors.email)}
              aria-describedby={fieldErrors.email ? emailErrorId : undefined}
              disabled={pending}
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }));
              }}
            />
            {email.trim().toLowerCase() !== continuity.email.trim().toLowerCase() &&
            email.trim() !== '' ? (
              <FieldDescription>
                This order used {continuity.email} at checkout. Use the same email if you want the
                order added to this account after verification.
              </FieldDescription>
            ) : null}
            {fieldErrors.email ? (
              <FieldError id={emailErrorId} className="text-xs text-destructive">
                {fieldErrors.email}
              </FieldError>
            ) : null}
          </Field>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field data-invalid={Boolean(fieldErrors.password)}>
              <FieldLabel htmlFor={`${formId}-password`}>Password</FieldLabel>
              <Input
                ref={passwordRef}
                id={`${formId}-password`}
                className="min-h-11 sm:min-h-9"
                type="password"
                autoComplete="new-password"
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={
                  fieldErrors.password ? `${passwordHintId} ${passwordErrorId}` : passwordHintId
                }
                disabled={pending}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  if (fieldErrors.password) {
                    setFieldErrors((prev) => ({ ...prev, password: undefined }));
                  }
                }}
              />
              <FieldDescription id={passwordHintId}>Use at least 8 characters.</FieldDescription>
              {fieldErrors.password ? (
                <FieldError id={passwordErrorId} className="text-xs text-destructive">
                  {fieldErrors.password}
                </FieldError>
              ) : null}
            </Field>
            <Field data-invalid={Boolean(fieldErrors.confirmPassword)}>
              <FieldLabel htmlFor={`${formId}-confirm-password`}>Confirm password</FieldLabel>
              <Input
                ref={confirmPasswordRef}
                id={`${formId}-confirm-password`}
                className="min-h-11 sm:min-h-9"
                type="password"
                autoComplete="new-password"
                aria-invalid={Boolean(fieldErrors.confirmPassword)}
                aria-describedby={fieldErrors.confirmPassword ? confirmPasswordErrorId : undefined}
                disabled={pending}
                value={confirmPassword}
                onChange={(event) => {
                  setConfirmPassword(event.target.value);
                  if (fieldErrors.confirmPassword) {
                    setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
                  }
                }}
              />
              {fieldErrors.confirmPassword ? (
                <FieldError id={confirmPasswordErrorId} className="text-xs text-destructive">
                  {fieldErrors.confirmPassword}
                </FieldError>
              ) : null}
            </Field>
          </div>

          {errorMessage ? (
            <FieldError className="text-sm text-destructive">{errorMessage}</FieldError>
          ) : null}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Button
              type="submit"
              disabled={pending}
              aria-busy={pending}
              className="min-h-11 sm:min-h-10"
            >
              {pending ? (
                <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />
              ) : null}
              <span>{pending ? 'Creating account…' : 'Create account'}</span>
            </Button>
            <p className="text-xs text-muted-foreground">
              Already have an account?{' '}
              <Link
                to={signInPathFor(
                  `${ROUTES.checkoutSuccess}${typeof window !== 'undefined' ? window.location.search : ''}`,
                )}
                className="font-medium text-foreground underline underline-offset-4"
              >
                Sign in
              </Link>
            </p>
          </div>
        </FieldGroup>
      </form>
    </section>
  );
}
