import { useId, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { z } from 'zod';

import { Button, FieldDescription, Input, Label } from '@spareparts/ui';

import { ApiError, ContractValidationError } from '../../../lib/api';
import { useCustomer } from '../../../lib/auth/customer-context';

const signUpSchema = z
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
      return 'We could not create an account with those details. If you already have an account, try signing in.';
    }
  }
  if (error instanceof ContractValidationError) {
    return 'We could not complete registration. Please try again.';
  }
  return 'We could not create your account right now. Try again.';
}

export function CustomerSignUpForm({ next }: { next: string }) {
  const { signUp } = useCustomer();
  const navigate = useNavigate();
  const formId = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmPasswordRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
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

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const parsed = signUpSchema.safeParse({ email, password, confirmPassword });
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
      void navigate(next, { replace: true });
    } catch (error) {
      setErrorMessage(signUpErrorMessage(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${formId}-email`}>Email</Label>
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
          <p id={emailErrorId} role="alert" className="text-xs text-destructive">
            {fieldErrors.email}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${formId}-password`}>Password</Label>
        <div className="relative">
          <Input
            ref={passwordRef}
            id={`${formId}-password`}
            className="min-h-11 pr-11 sm:min-h-9"
            type={showPasswords ? 'text' : 'password'}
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
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={showPasswords ? 'Hide passwords' : 'Show passwords'}
            aria-pressed={showPasswords}
            onClick={() => setShowPasswords((current) => !current)}
            className="absolute right-1 top-1/2 -translate-y-1/2"
          >
            {showPasswords ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          </Button>
        </div>
        <FieldDescription id={passwordHintId}>Use at least 8 characters.</FieldDescription>
        {fieldErrors.password ? (
          <p id={passwordErrorId} role="alert" className="text-xs text-destructive">
            {fieldErrors.password}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${formId}-confirm-password`}>Confirm password</Label>
        <Input
          ref={confirmPasswordRef}
          id={`${formId}-confirm-password`}
          className="min-h-11 sm:min-h-9"
          type={showPasswords ? 'text' : 'password'}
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
          <p id={confirmPasswordErrorId} role="alert" className="text-xs text-destructive">
            {fieldErrors.confirmPassword}
          </p>
        ) : null}
      </div>

      {errorMessage ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage}
        </p>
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
        <span role="status">{pending ? 'Creating account…' : 'Create account'}</span>
      </Button>
    </form>
  );
}
