/**
 * Change-password form for platform staff.
 *
 * @remarks
 * Requires the current password (step-up), validates client-side, and calls
 * `POST /auth/password/change`. On success the server revokes every session
 * on the account, so the caller signs the user out locally.
 */

import { useId, useRef, useState, type FormEvent } from 'react';
import { z } from 'zod';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import { apiClient } from '../../lib/api';
import { useMerchantAuth } from '../../lib/auth/merchant-auth-context';
import { MerchantButton } from '@/components/page/merchant-button';

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: z.string().min(8, 'Use at least 8 characters').max(128),
    confirmPassword: z.string(),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

/**
 * Renders the authenticated password-change form.
 *
 * @param onSuccess - Called after the server accepts the change and revokes sessions.
 * @param description - Optional lead-in shown above the fields.
 */
export function ChangePasswordForm({
  onSuccess,
  description,
}: {
  onSuccess?: () => void;
  description?: string;
}) {
  const { clearLocalSession } = useMerchantAuth();
  const formId = useId();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<{
    currentPassword?: string;
    newPassword?: string;
    confirmPassword?: string;
  }>({});
  const currentRef = useRef<HTMLInputElement>(null);
  const newRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const parsed = changePasswordSchema.safeParse({
      currentPassword,
      newPassword,
      confirmPassword,
    });
    if (!parsed.success) {
      const errors = z.flattenError(parsed.error).fieldErrors;
      setFieldErrors({
        currentPassword: errors.currentPassword?.[0],
        newPassword: errors.newPassword?.[0],
        confirmPassword: errors.confirmPassword?.[0],
      });
      const firstInvalid = errors.currentPassword
        ? currentRef
        : errors.newPassword
          ? newRef
          : confirmRef;
      firstInvalid.current?.focus();
      return;
    }
    setFieldErrors({});
    setPending(true);
    setErrorMessage(undefined);
    try {
      await apiClient.post(
        '/auth/password/change',
        {
          currentPassword: parsed.data.currentPassword,
          newPassword: parsed.data.newPassword,
        },
        { auth: 'required', schema: z.object({ success: z.literal(true) }) },
      );
      // The server revoked every session for this account; drop local tokens
      // so the auth provider transitions to the signed-out state.
      clearLocalSession();
      onSuccess?.();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Password change failed';
      setErrorMessage(
        /incorrect|reused|previously/i.test(message)
          ? message
          : 'The password could not be changed. Check your current password and try again.',
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <form noValidate onSubmit={onSubmit} className="grid max-w-md gap-4">
      <FieldGroup>
        {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
        <Field data-invalid={Boolean(fieldErrors.currentPassword)}>
          <FieldLabel htmlFor={`${formId}-current`}>Current password</FieldLabel>
          <Input
            id={`${formId}-current`}
            ref={currentRef}
            type="password"
            autoComplete="current-password"
            aria-required="true"
            aria-invalid={Boolean(fieldErrors.currentPassword)}
            aria-describedby={fieldErrors.currentPassword ? `${formId}-current-error` : undefined}
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
          />
          {fieldErrors.currentPassword ? (
            <FieldError id={`${formId}-current-error`} className="text-xs text-destructive">
              {fieldErrors.currentPassword}
            </FieldError>
          ) : null}
        </Field>
        <Field data-invalid={Boolean(fieldErrors.newPassword)}>
          <FieldLabel htmlFor={`${formId}-new`}>New password</FieldLabel>
          <Input
            id={`${formId}-new`}
            ref={newRef}
            type="password"
            autoComplete="new-password"
            aria-required="true"
            aria-invalid={Boolean(fieldErrors.newPassword)}
            aria-describedby={
              fieldErrors.newPassword ? `${formId}-new-error` : `${formId}-new-hint`
            }
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
          />
          {fieldErrors.newPassword ? (
            <FieldError id={`${formId}-new-error`} className="text-xs text-destructive">
              {fieldErrors.newPassword}
            </FieldError>
          ) : (
            <FieldDescription id={`${formId}-new-hint`}>
              At least 8 characters; previous passwords cannot be reused.
            </FieldDescription>
          )}
        </Field>
        <Field data-invalid={Boolean(fieldErrors.confirmPassword)}>
          <FieldLabel htmlFor={`${formId}-confirm`}>Confirm new password</FieldLabel>
          <Input
            id={`${formId}-confirm`}
            ref={confirmRef}
            type="password"
            autoComplete="new-password"
            aria-required="true"
            aria-invalid={Boolean(fieldErrors.confirmPassword)}
            aria-describedby={fieldErrors.confirmPassword ? `${formId}-confirm-error` : undefined}
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
          />
          {fieldErrors.confirmPassword ? (
            <FieldError id={`${formId}-confirm-error`} className="text-xs text-destructive">
              {fieldErrors.confirmPassword}
            </FieldError>
          ) : null}
        </Field>
        {errorMessage ? (
          <FieldError className="text-xs text-destructive">{errorMessage}</FieldError>
        ) : null}
        <div>
          <MerchantButton disabled={pending} type="submit">
            {pending ? 'Changing password…' : 'Change password'}
          </MerchantButton>
        </div>
        <FieldDescription>
          Changing your password signs out every session on this account.
        </FieldDescription>
      </FieldGroup>
    </form>
  );
}
