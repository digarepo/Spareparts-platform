import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { z } from 'zod';

import { Button } from '@spareparts/ui/components/ui/button';
import { Field, FieldError, FieldGroup, FieldLabel } from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';

import { ApiError, ContractValidationError } from '../../../lib/api';
import { CustomerMfaRequiredError } from '../../../lib/auth/customer-auth';
import { useCustomer } from '../../../lib/auth/customer-context';

const signInSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')),
  password: z.string().min(1, 'Enter your password.'),
});

function signInErrorMessage(error: unknown): string {
  if (error instanceof CustomerMfaRequiredError) {
    return 'This account needs extra verification that is not available in the storefront yet.';
  }
  if (error instanceof ApiError) {
    if (error.isUnauthorized || error.isForbidden) return 'The email or password is incorrect.';
    if (error.isRateLimited) return 'Too many attempts. Wait a moment and try again.';
    if (error.code === 'NETWORK_ERROR') {
      return 'We could not connect. Check your connection and try again.';
    }
  }
  if (error instanceof ContractValidationError) {
    return 'We could not complete sign-in. Please try again.';
  }
  return 'We could not sign you in right now. Try again.';
}

export function CustomerSignInForm({
  next,
  forgotPasswordTo,
  footer,
}: {
  next: string;
  forgotPasswordTo?: string;
  footer?: ReactNode;
}) {
  const { signIn } = useCustomer();
  const navigate = useNavigate();
  const formId = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [errorMessage, setErrorMessage] = useState<string>();
  const [pending, setPending] = useState(false);

  const emailErrorId = `${formId}-email-error`;
  const passwordErrorId = `${formId}-password-error`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const parsed = signInSchema.safeParse({ email, password });
    if (!parsed.success) {
      const errors = z.flattenError(parsed.error).fieldErrors;
      setFieldErrors({ email: errors.email?.[0], password: errors.password?.[0] });
      (errors.email ? emailRef : passwordRef).current?.focus();
      return;
    }

    setFieldErrors({});
    setErrorMessage(undefined);
    setPending(true);
    try {
      await signIn(parsed.data.email, parsed.data.password);
      void navigate(next, { replace: true });
    } catch (error) {
      setErrorMessage(signInErrorMessage(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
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
          {fieldErrors.email ? (
            <FieldError id={emailErrorId} className="text-xs">
              {fieldErrors.email}
            </FieldError>
          ) : null}
        </Field>

        <Field data-invalid={Boolean(fieldErrors.password)}>
          <div className="flex items-center gap-3">
            <FieldLabel htmlFor={`${formId}-password`}>Password</FieldLabel>
            {forgotPasswordTo ? (
              <Link
                to={forgotPasswordTo}
                className="ml-auto inline-flex min-h-7 items-center rounded-sm text-xs font-normal text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                Forgot password?
              </Link>
            ) : null}
          </div>
          <div className="relative">
            <Input
              ref={passwordRef}
              id={`${formId}-password`}
              className="min-h-11 pr-11 sm:min-h-9"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              aria-invalid={Boolean(fieldErrors.password)}
              aria-describedby={fieldErrors.password ? passwordErrorId : undefined}
              disabled={pending}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (fieldErrors.password) {
                  setFieldErrors((prev) => ({ ...prev, password: undefined }));
                }
              }}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((current) => !current)}
              className="absolute right-1 top-1/2 -translate-y-1/2"
            >
              {showPassword ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
            </Button>
          </div>
          {fieldErrors.password ? (
            <FieldError id={passwordErrorId} className="text-xs">
              {fieldErrors.password}
            </FieldError>
          ) : null}
        </Field>

        {errorMessage ? <FieldError className="text-sm">{errorMessage}</FieldError> : null}

        <Button
          type="submit"
          disabled={pending}
          aria-busy={pending}
          className="mt-1 min-h-11 sm:min-h-10"
        >
          {pending ? (
            <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />
          ) : null}
          <span>{pending ? 'Signing in…' : 'Sign in'}</span>
        </Button>
        {footer}
      </FieldGroup>
    </form>
  );
}
