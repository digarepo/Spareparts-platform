/**
 * Defines the public `register` route for merchant self-registration.
 *
 * @remarks
 * - **Scope:** merchant onboarding entry point.
 * - **Authority:** the IAM tenant-registration boundary; no session is issued.
 * - **Invariants:** renders outside the guarded shell; successful registration
 *   confirms the pending state and directs the merchant to sign in after
 *   platform approval.
 */

import { useId, useRef, useState, type FormEvent } from 'react';
import { LockKeyhole, LoaderCircle } from 'lucide-react';
import { Link } from 'react-router';
import { z } from 'zod';

import { TenantRegistrationResponseSchema } from '@spareparts/contracts/iam';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@spareparts/ui/components/ui/card';
import { Input } from '@spareparts/ui/components/ui/input';
import { Field, FieldError, FieldGroup, FieldLabel } from '@spareparts/ui/components/ui/field';

import type { Route } from './+types/register';

import { apiClient, ApiError, ContractValidationError } from '../lib/api';
import { MerchantButton } from '@/components/page';

export function meta(_: Route.MetaArgs) {
  return [
    { title: 'Register your store · Spareparts merchant' },
    { name: 'description', content: 'Register a merchant store on Spareparts.' },
  ];
}

const registerSchema = z.object({
  tenantName: z.string().trim().min(2, 'Enter your store name.').max(120),
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')),
  password: z.string().min(8, 'Use at least 8 characters.').max(128),
  confirmPassword: z.string(),
});

function registerErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 409) return 'That email is already registered. Try signing in instead.';
    if (error.code === 'NETWORK_ERROR')
      return 'We couldn’t connect. Check your connection and try again.';
  }
  if (error instanceof ContractValidationError) {
    return 'We couldn’t complete registration. Please try again.';
  }
  return 'Registration failed. Try again.';
}

export default function RegisterRoute() {
  const formId = useId();
  const [tenantName, setTenantName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>();
  const [registeredName, setRegisteredName] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<{
    tenantName?: string;
    email?: string;
    password?: string;
    confirmPassword?: string;
  }>({});
  const tenantNameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmPasswordRef = useRef<HTMLInputElement>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const parsed = registerSchema.safeParse({ tenantName, email, password, confirmPassword });
    if (!parsed.success) {
      const errors = z.flattenError(parsed.error).fieldErrors;
      setFieldErrors({
        tenantName: errors.tenantName?.[0],
        email: errors.email?.[0],
        password: errors.password?.[0],
        confirmPassword: errors.confirmPassword?.[0],
      });
      const firstError = errors.tenantName
        ? tenantNameRef
        : errors.email
          ? emailRef
          : errors.password
            ? passwordRef
            : confirmPasswordRef;
      firstError.current?.focus();
      return;
    }
    if (password !== confirmPassword) {
      setFieldErrors({ confirmPassword: 'Passwords do not match.' });
      confirmPasswordRef.current?.focus();
      return;
    }
    setFieldErrors({});
    setPending(true);
    setErrorMessage(undefined);

    try {
      const response = await apiClient.post(
        '/auth/register/tenant',
        {
          tenantName: parsed.data.tenantName,
          email: parsed.data.email,
          password: parsed.data.password,
        },
        { auth: 'none', schema: TenantRegistrationResponseSchema },
      );
      setRegisteredName(response.tenantName);
    } catch (error) {
      setErrorMessage(registerErrorMessage(error));
    } finally {
      setPending(false);
    }
  }

  if (registeredName) {
    return (
      <main className="flex min-h-svh w-full items-center justify-center bg-muted/40 px-4 py-10">
        <div className="flex w-full max-w-md flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Registration received</CardTitle>
              <CardDescription>{registeredName} is now pending platform review.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <p className="text-xs text-muted-foreground">
                Our team reviews every new merchant before activation. Once approved, you can sign
                in with your email and password to complete your store profile, upload licensing
                documents, and start selling.
              </p>
              <Link
                to="/sign-in"
                className="text-sm font-medium text-primary underline-offset-4 hover:underline"
              >
                Go to sign in
              </Link>
            </CardContent>
          </Card>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-svh w-full items-center justify-center bg-muted/40 px-4 py-10">
      <div className="flex w-full max-w-md flex-col gap-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex size-10 items-center justify-center rounded-xl border bg-card shadow-xs">
            <LockKeyhole aria-hidden="true" className="size-5" />
          </div>
          <h1 className="text-lg font-semibold tracking-tight">Merchant dashboard</h1>
          <p className="text-xs text-muted-foreground">Spareparts</p>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Register your store</CardTitle>
            <CardDescription>
              Create your merchant account. Selling starts after platform approval.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form className="flex flex-col gap-4" noValidate onSubmit={onSubmit}>
              <FieldGroup>
                <Field data-invalid={Boolean(fieldErrors.tenantName)}>
                  <FieldLabel htmlFor={`${formId}-tenant-name`}>Store name</FieldLabel>
                  <Input
                    ref={tenantNameRef}
                    aria-describedby={
                      fieldErrors.tenantName ? `${formId}-tenant-name-error` : undefined
                    }
                    aria-invalid={fieldErrors.tenantName ? true : undefined}
                    autoComplete="organization"
                    id={`${formId}-tenant-name`}
                    onChange={(event) => setTenantName(event.target.value)}
                    placeholder="Addis Auto Parts"
                    value={tenantName}
                  />
                  {fieldErrors.tenantName ? (
                    <FieldError
                      className="text-xs text-destructive"
                      id={`${formId}-tenant-name-error`}
                    >
                      {fieldErrors.tenantName}
                    </FieldError>
                  ) : undefined}
                </Field>
                <Field data-invalid={Boolean(fieldErrors.email)}>
                  <FieldLabel htmlFor={`${formId}-email`}>Email</FieldLabel>
                  <Input
                    ref={emailRef}
                    aria-describedby={fieldErrors.email ? `${formId}-email-error` : undefined}
                    aria-invalid={fieldErrors.email ? true : undefined}
                    autoComplete="email"
                    id={`${formId}-email`}
                    inputMode="email"
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="owner@example.com"
                    type="email"
                    value={email}
                  />
                  {fieldErrors.email ? (
                    <FieldError className="text-xs text-destructive" id={`${formId}-email-error`}>
                      {fieldErrors.email}
                    </FieldError>
                  ) : undefined}
                </Field>
                <Field data-invalid={Boolean(fieldErrors.password)}>
                  <FieldLabel htmlFor={`${formId}-password`}>Password</FieldLabel>
                  <Input
                    ref={passwordRef}
                    aria-describedby={fieldErrors.password ? `${formId}-password-error` : undefined}
                    aria-invalid={fieldErrors.password ? true : undefined}
                    autoComplete="new-password"
                    id={`${formId}-password`}
                    onChange={(event) => setPassword(event.target.value)}
                    type="password"
                    value={password}
                  />
                  {fieldErrors.password ? (
                    <FieldError
                      className="text-xs text-destructive"
                      id={`${formId}-password-error`}
                    >
                      {fieldErrors.password}
                    </FieldError>
                  ) : undefined}
                </Field>
                <Field data-invalid={Boolean(fieldErrors.confirmPassword)}>
                  <FieldLabel htmlFor={`${formId}-confirm-password`}>Confirm password</FieldLabel>
                  <Input
                    ref={confirmPasswordRef}
                    aria-describedby={
                      fieldErrors.confirmPassword ? `${formId}-confirm-password-error` : undefined
                    }
                    aria-invalid={fieldErrors.confirmPassword ? true : undefined}
                    autoComplete="new-password"
                    id={`${formId}-confirm-password`}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    type="password"
                    value={confirmPassword}
                  />
                  {fieldErrors.confirmPassword ? (
                    <FieldError
                      className="text-xs text-destructive"
                      id={`${formId}-confirm-password-error`}
                    >
                      {fieldErrors.confirmPassword}
                    </FieldError>
                  ) : undefined}
                </Field>
                {errorMessage ? (
                  <FieldError className="text-xs text-destructive">{errorMessage}</FieldError>
                ) : undefined}
                <MerchantButton className="w-full" disabled={pending} type="submit">
                  {pending ? (
                    <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
                  ) : undefined}
                  {pending ? 'Registering…' : 'Register store'}
                </MerchantButton>
                <p className="text-center text-xs text-muted-foreground">
                  Already registered?{' '}
                  <Link
                    to="/sign-in"
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    Sign in
                  </Link>
                </p>
              </FieldGroup>
            </form>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
