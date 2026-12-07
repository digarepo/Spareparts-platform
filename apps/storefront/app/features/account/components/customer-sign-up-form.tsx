import { useId, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { z } from 'zod';

import { EthiopianPhoneSchema } from '@spareparts/contracts/checkout';
import {
  Button,
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  Input,
} from '@spareparts/ui';

import { ApiError, ContractValidationError } from '../../../lib/api';
import { useCustomer } from '../../../lib/auth/customer-context';
import { PasswordStrengthMeter } from './password-strength-meter';

const signUpSchema = z
  .object({
    displayName: z.string().trim().min(1, 'Enter your full name.').max(120),
    email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')),
    phone: z
      .string()
      .trim()
      .refine((value) => value === '' || EthiopianPhoneSchema.safeParse(value).success, {
        message: 'Enter a valid Ethiopian mobile number, such as 0911223344.',
      }),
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

/**
 * Customer self-registration (STOREUI12-100).
 *
 * @remarks
 * Data collection follows big-tech practice (Amazon, eBay, Etsy): name,
 * email, and password are the account baseline. Phone stays optional because
 * a meaningful share of buyers will not hand one to a store; the inline
 * justification follows Baymard guidance. Delivery addresses are checkout
 * data and are never collected here.
 */
export function CustomerSignUpForm({ next }: { next: string }) {
  const { signUp } = useCustomer();
  const navigate = useNavigate();
  const formId = useId();
  const displayNameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmPasswordRef = useRef<HTMLInputElement>(null);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{
    displayName?: string;
    email?: string;
    phone?: string;
    password?: string;
    confirmPassword?: string;
  }>({});
  const [errorMessage, setErrorMessage] = useState<string>();
  const [pending, setPending] = useState(false);

  const displayNameErrorId = `${formId}-display-name-error`;
  const emailErrorId = `${formId}-email-error`;
  const phoneHintId = `${formId}-phone-hint`;
  const phoneErrorId = `${formId}-phone-error`;
  const passwordHintId = `${formId}-password-hint`;
  const passwordMeterId = `${formId}-password-meter`;
  const passwordErrorId = `${formId}-password-error`;
  const confirmPasswordErrorId = `${formId}-confirm-password-error`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const parsed = signUpSchema.safeParse({ displayName, email, phone, password, confirmPassword });
    if (!parsed.success) {
      const errors = z.flattenError(parsed.error).fieldErrors;
      setFieldErrors({
        displayName: errors.displayName?.[0],
        email: errors.email?.[0],
        phone: errors.phone?.[0],
        password: errors.password?.[0],
        confirmPassword: errors.confirmPassword?.[0],
      });
      (errors.displayName
        ? displayNameRef
        : errors.email
          ? emailRef
          : errors.phone
            ? phoneRef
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
      const normalizedPhone = parsed.data.phone
        ? EthiopianPhoneSchema.parse(parsed.data.phone)
        : undefined;
      await signUp(parsed.data.email, parsed.data.password, {
        displayName: parsed.data.displayName,
        phone: normalizedPhone,
      });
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
      className="rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <FieldGroup>
        <Field data-invalid={Boolean(fieldErrors.displayName) || undefined}>
          <FieldLabel htmlFor={`${formId}-display-name`}>Full name</FieldLabel>
          <Input
            ref={displayNameRef}
            id={`${formId}-display-name`}
            className="min-h-11 sm:min-h-9"
            type="text"
            autoComplete="name"
            aria-invalid={Boolean(fieldErrors.displayName)}
            aria-describedby={fieldErrors.displayName ? displayNameErrorId : undefined}
            disabled={pending}
            value={displayName}
            onChange={(event) => {
              setDisplayName(event.target.value);
              if (fieldErrors.displayName) {
                setFieldErrors((prev) => ({ ...prev, displayName: undefined }));
              }
            }}
          />
          {fieldErrors.displayName ? (
            <FieldError id={displayNameErrorId} role="alert">
              {fieldErrors.displayName}
            </FieldError>
          ) : null}
        </Field>

        <Field data-invalid={Boolean(fieldErrors.email) || undefined}>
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
            <FieldError id={emailErrorId} role="alert">
              {fieldErrors.email}
            </FieldError>
          ) : null}
        </Field>

        <Field data-invalid={Boolean(fieldErrors.phone) || undefined}>
          <FieldLabel htmlFor={`${formId}-phone`}>
            Phone <span className="font-normal text-muted-foreground">(optional)</span>
          </FieldLabel>
          <Input
            ref={phoneRef}
            id={`${formId}-phone`}
            className="min-h-11 sm:min-h-9"
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            placeholder="0911223344"
            aria-invalid={Boolean(fieldErrors.phone)}
            aria-describedby={
              [phoneHintId, fieldErrors.phone ? phoneErrorId : undefined]
                .filter(Boolean)
                .join(' ') || undefined
            }
            disabled={pending}
            value={phone}
            onChange={(event) => {
              setPhone(event.target.value);
              if (fieldErrors.phone) setFieldErrors((prev) => ({ ...prev, phone: undefined }));
            }}
          />
          <FieldDescription id={phoneHintId}>
            Couriers may call you about delivery.
          </FieldDescription>
          {fieldErrors.phone ? (
            <FieldError id={phoneErrorId} role="alert">
              {fieldErrors.phone}
            </FieldError>
          ) : null}
        </Field>

        <Field data-invalid={Boolean(fieldErrors.password) || undefined}>
          <FieldLabel htmlFor={`${formId}-password`}>Password</FieldLabel>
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
            <button
              type="button"
              onClick={() => setShowPasswords((current) => !current)}
              aria-label={showPasswords ? 'Hide passwords' : 'Show passwords'}
              aria-pressed={showPasswords}
              className="absolute right-1.5 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              {showPasswords ? (
                <EyeOff aria-hidden className="size-4" />
              ) : (
                <Eye aria-hidden className="size-4" />
              )}
            </button>
          </div>
          <PasswordStrengthMeter password={password} id={passwordMeterId} />
          <FieldDescription id={passwordHintId}>Use at least 8 characters.</FieldDescription>
          {fieldErrors.password ? (
            <FieldError id={passwordErrorId} role="alert">
              {fieldErrors.password}
            </FieldError>
          ) : null}
        </Field>

        <Field data-invalid={Boolean(fieldErrors.confirmPassword) || undefined}>
          <FieldLabel htmlFor={`${formId}-confirm-password`}>Confirm password</FieldLabel>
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
            <FieldError id={confirmPasswordErrorId} role="alert">
              {fieldErrors.confirmPassword}
            </FieldError>
          ) : null}
        </Field>

        {errorMessage ? (
          <p
            role="alert"
            className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-foreground"
          >
            {errorMessage}
          </p>
        ) : null}

        <Button type="submit" className="min-h-11 sm:min-h-10" disabled={pending}>
          {pending ? (
            <>
              <LoaderCircle
                aria-hidden
                className="size-4 animate-spin motion-reduce:animate-none"
              />
              Creating your account…
            </>
          ) : (
            'Create account'
          )}
        </Button>
      </FieldGroup>
    </form>
  );
}
