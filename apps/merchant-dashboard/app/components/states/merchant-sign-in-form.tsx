import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { z } from 'zod';

import { AuthResponseSchema, LoginResponseSchema } from '@spareparts/contracts/iam';

import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';

import { apiClient, ApiError, ContractValidationError } from '../../lib/api';
import { useMerchantAuth } from '../../lib/auth/merchant-auth-context';
import { storeAuthTokens } from '../../lib/auth/session-storage';
import { MerchantButton } from '@/components/page/merchant-button';

const signInSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')),
  password: z.string().min(1, 'Enter your password.'),
});

function signInErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'The email or password is incorrect.';
    if (error.code === 'NETWORK_ERROR')
      return 'We couldn’t connect. Check your connection and try again.';
  }
  if (error instanceof ContractValidationError) {
    return 'We couldn’t complete sign-in. Please try again.';
  }
  return 'Sign-in failed. Try again.';
}

function mfaErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401)
      return 'That code did not work. Check your authenticator and try again.';
    if (error.code === 'NETWORK_ERROR')
      return 'We couldn’t connect. Check your connection and try again.';
  }
  return 'Verification failed. Try again.';
}

/** Authenticates a real platform account through the backend IAM boundary. */
export function MerchantSignInForm({ footer }: { footer?: ReactNode }) {
  const { refreshAuth } = useMerchantAuth();
  const formId = useId();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>();
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [mfaTicket, setMfaTicket] = useState<string>();
  const [mfaCode, setMfaCode] = useState('');
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const mfaCodeRef = useRef<HTMLInputElement>(null);

  function validateField(field: 'email' | 'password', value: string) {
    const result = signInSchema.shape[field].safeParse(value);
    setFieldErrors((previous) => ({
      ...previous,
      [field]: result.success ? undefined : result.error.issues[0]?.message,
    }));
  }

  // Chrome's password manager takes focus for its fingerprint or password prompt
  // before it fills the fields, so empty fields and blurs to another window wait for submit.
  function validateOnBlur(field: 'email' | 'password', value: string) {
    if (!value || !document.hasFocus()) return;
    validateField(field, value);
  }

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
    setPending(true);
    setErrorMessage(undefined);

    try {
      const response = await apiClient.post(
        '/auth/login',
        { ...parsed.data, scopeCode: 'tenant' },
        { auth: 'none', schema: LoginResponseSchema },
      );
      if ('mfaRequired' in response) {
        setMfaTicket(response.mfaTicket);
        setErrorMessage(undefined);
        setTimeout(() => mfaCodeRef.current?.focus(), 0);
        return;
      }
      if ('accessToken' in response) {
        storeAuthTokens({
          accessToken: response.accessToken,
          refreshToken: response.refreshToken,
        });
      }
      await refreshAuth();
    } catch (error) {
      setErrorMessage(signInErrorMessage(error));
    } finally {
      setPending(false);
    }
  }

  async function onMfaSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !mfaTicket) return;
    if (!/^\d{6}$/.test(mfaCode.replace(/\s+/g, '')) && mfaCode.trim().length < 8) {
      setErrorMessage('Enter the 6-digit code from your authenticator app.');
      mfaCodeRef.current?.focus();
      return;
    }
    setPending(true);
    setErrorMessage(undefined);

    try {
      const response = await apiClient.post(
        '/auth/mfa/verify',
        { mfaTicket, code: mfaCode.trim() },
        { auth: 'none', schema: AuthResponseSchema },
      );
      storeAuthTokens({
        accessToken: response.accessToken,
        refreshToken: response.refreshToken,
      });
      await refreshAuth();
    } catch (error) {
      setErrorMessage(mfaErrorMessage(error));
    } finally {
      setPending(false);
    }
  }

  if (mfaTicket) {
    return (
      <form noValidate onSubmit={onMfaSubmit} className="w-full">
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={`${formId}-mfa`}>Verification code</FieldLabel>
            <Input
              ref={mfaCodeRef}
              id={`${formId}-mfa`}
              name="mfa-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoCorrect="off"
              spellCheck={false}
              aria-required="true"
              disabled={pending}
              value={mfaCode}
              onChange={(event) => {
                setMfaCode(event.target.value);
                setErrorMessage(undefined);
              }}
              className="min-h-11 text-base tracking-[0.35em] sm:text-sm"
              placeholder="000000"
            />
            <FieldDescription>
              Enter the 6-digit code from your authenticator app, or a recovery code.
            </FieldDescription>
          </Field>
          {errorMessage ? (
            <FieldError className="text-xs leading-5">{errorMessage}</FieldError>
          ) : null}
          <div className="flex flex-col gap-3">
            <MerchantButton type="submit" disabled={pending} aria-busy={pending} className="w-full">
              {pending ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : null}
              <span>{pending ? 'Verifying…' : 'Verify and sign in'}</span>
            </MerchantButton>
            <MerchantButton
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => {
                setMfaTicket(undefined);
                setMfaCode('');
                setErrorMessage(undefined);
              }}
              className="min-h-11 w-full"
            >
              Back to sign in
            </MerchantButton>
          </div>
        </FieldGroup>
      </form>
    );
  }

  return (
    <form noValidate onSubmit={onSubmit} className="w-full">
      <FieldGroup>
        <div className="grid gap-4">
          <Field data-invalid={Boolean(fieldErrors.email)}>
            <FieldLabel htmlFor={`${formId}-email`}>Work email</FieldLabel>
            <Input
              id={`${formId}-email`}
              name="email"
              type="email"
              autoCapitalize="none"
              autoComplete="username"
              autoCorrect="off"
              inputMode="email"
              spellCheck={false}
              ref={emailRef}
              aria-required="true"
              aria-invalid={Boolean(fieldErrors.email)}
              aria-describedby={fieldErrors.email ? `${formId}-email-error` : undefined}
              disabled={pending}
              value={email}
              onBlur={(event) => validateOnBlur('email', event.currentTarget.value)}
              onChange={(event) => {
                setEmail(event.target.value);
                setErrorMessage(undefined);
                if (fieldErrors.email) validateField('email', event.target.value);
              }}
              className="min-h-11 text-base sm:text-sm"
            />
            {fieldErrors.email ? (
              <FieldError id={`${formId}-email-error`} className="text-xs">
                {fieldErrors.email}
              </FieldError>
            ) : null}
          </Field>
          <Field data-invalid={Boolean(fieldErrors.password)}>
            <FieldLabel htmlFor={`${formId}-password`}>Password</FieldLabel>
            <div className="relative">
              <Input
                ref={passwordRef}
                id={`${formId}-password`}
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                aria-required="true"
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={fieldErrors.password ? `${formId}-password-error` : undefined}
                disabled={pending}
                value={password}
                onBlur={(event) => validateOnBlur('password', event.currentTarget.value)}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setErrorMessage(undefined);
                  if (fieldErrors.password) validateField('password', event.target.value);
                }}
                className="min-h-11 pr-12 text-base sm:text-sm"
              />
              <MerchantButton
                type="button"
                variant="ghost"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                aria-controls={`${formId}-password`}
                onClick={() => setShowPassword((previous) => !previous)}
                className="absolute inset-y-0 right-0 h-11 w-11"
              >
                {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </MerchantButton>
            </div>
            {fieldErrors.password ? (
              <FieldError id={`${formId}-password-error`} className="text-xs">
                {fieldErrors.password}
              </FieldError>
            ) : null}
          </Field>
        </div>

        {errorMessage ? (
          <FieldError className="text-xs leading-5">{errorMessage}</FieldError>
        ) : null}

        <div className="flex flex-col gap-3">
          <MerchantButton type="submit" disabled={pending} aria-busy={pending} className="w-full">
            {pending ? (
              <LoaderCircle
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
              />
            ) : null}
            <span>{pending ? 'Signing in…' : 'Sign in'}</span>
          </MerchantButton>
          {footer}
        </div>
      </FieldGroup>
    </form>
  );
}
