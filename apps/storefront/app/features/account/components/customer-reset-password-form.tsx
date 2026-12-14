import { useId, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Eye, EyeOff, LoaderCircle } from 'lucide-react';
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
import { PasswordStrengthMeter } from './password-strength-meter';
import { confirmCustomerPasswordReset } from '../../../lib/auth/customer-auth';

const resetPasswordSchema = z
  .object({
    password: z.string().min(8, 'Use at least 8 characters.').max(128),
    confirmPassword: z.string().min(1, 'Confirm your password.'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match.',
  });

function resetErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.isUnauthorized || error.isForbidden || error.status === 400) {
      return 'This reset link is invalid or has expired. Request a new link.';
    }
    if (error.isRateLimited) return 'Too many attempts. Wait a moment and try again.';
    if (error.code === 'NETWORK_ERROR') {
      return 'We could not connect. Check your connection and try again.';
    }
  }
  if (error instanceof ContractValidationError) {
    return 'We could not complete the reset. Please try again.';
  }
  return 'We could not reset your password right now. Try again.';
}

export function CustomerResetPasswordForm({ token }: { token: string }) {
  const navigate = useNavigate();
  const formId = useId();
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmPasswordRef = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ password?: string; confirmPassword?: string }>(
    {},
  );
  const [errorMessage, setErrorMessage] = useState<string>();
  const [pending, setPending] = useState(false);
  const passwordHintId = `${formId}-password-hint`;
  const passwordMeterId = `${formId}-password-meter`;
  const passwordErrorId = `${formId}-password-error`;
  const confirmPasswordErrorId = `${formId}-confirm-password-error`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const parsed = resetPasswordSchema.safeParse({ password, confirmPassword });
    if (!parsed.success) {
      const errors = z.flattenError(parsed.error).fieldErrors;
      setFieldErrors({
        password: errors.password?.[0],
        confirmPassword: errors.confirmPassword?.[0],
      });
      (errors.password ? passwordRef : confirmPasswordRef).current?.focus();
      return;
    }

    setFieldErrors({});
    setErrorMessage(undefined);
    setPending(true);
    try {
      await confirmCustomerPasswordReset(token, parsed.data.password);
      void navigate('/account?reset=success', { replace: true });
    } catch (error) {
      setErrorMessage(resetErrorMessage(error));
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
      <FieldGroup>
        <Field data-invalid={Boolean(fieldErrors.password)}>
          <FieldLabel htmlFor={`${formId}-password`}>New password</FieldLabel>
          <div className="relative">
            <Input
              ref={passwordRef}
              id={`${formId}-password`}
              className="min-h-11 pr-11 sm:min-h-9"
              type={showPasswords ? 'text' : 'password'}
              autoComplete="new-password"
              aria-invalid={Boolean(fieldErrors.password)}
              aria-describedby={
                [
                  passwordMeterId,
                  passwordHintId,
                  fieldErrors.password ? passwordErrorId : undefined,
                ]
                  .filter(Boolean)
                  .join(' ') || undefined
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
          <PasswordStrengthMeter password={password} id={passwordMeterId} />
          <FieldDescription id={passwordHintId}>Use at least 8 characters.</FieldDescription>
          {fieldErrors.password ? (
            <FieldError id={passwordErrorId} className="text-xs text-destructive">
              {fieldErrors.password}
            </FieldError>
          ) : null}
        </Field>

        <Field data-invalid={Boolean(fieldErrors.confirmPassword)}>
          <FieldLabel htmlFor={`${formId}-confirm-password`}>Confirm new password</FieldLabel>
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
            <FieldError id={confirmPasswordErrorId} className="text-xs text-destructive">
              {fieldErrors.confirmPassword}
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
          <span>{pending ? 'Resetting password…' : 'Reset password'}</span>
        </Button>
      </FieldGroup>
    </form>
  );
}
