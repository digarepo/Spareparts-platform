/**
 * Defines the public `invite/accept` route for staff invitation onboarding.
 *
 * @remarks
 * - **Scope:** merchant-dashboard invitation acceptance, outside the guarded shell.
 * - **Authority:** backend `/auth/invite/accept` — the bearer token from the
 *   invitation link is the credential for this one request.
 * - **Invariants:** the invitee chooses their own password; the raw token is
 *   never echoed back, logged, or stored.
 */

import { useId, useRef, useState } from 'react';
import { CircleCheck, KeyRound } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@spareparts/ui/components/ui/card';
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import { toast } from '@spareparts/ui/components/ui/sonner';
import { InviteAcceptRequestSchema } from '@spareparts/contracts/iam';

import type { Route } from './+types/invite-accept';

import { apiClient, ApiError } from '../lib/api';
import { z } from 'zod';
import { MerchantButton } from '@/components/page';

const InviteAcceptResponseSchema = z.object({ accepted: z.literal(true) });

/**
 * Provides document metadata for the invitation acceptance route.
 *
 * @param _ - React Router metadata arguments, unused for this static metadata.
 * @returns Static title and description metadata.
 */
export function meta(_: Route.MetaArgs) {
  return [
    { title: 'Accept invitation · Spareparts platform admin' },
    { name: 'description', content: 'Set a password to activate your staff account.' },
  ];
}

/**
 * Renders the invitation acceptance form: set a password against the link token.
 *
 * @returns The acceptance card or a confirmation once the credential is set.
 */
export default function InviteAcceptRoute() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';
  const formId = useId();
  const passwordRef = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState<{ password?: string; confirmPassword?: string }>({});
  const [pending, setPending] = useState(false);
  const [accepted, setAccepted] = useState(false);

  const passwordErrorId = `${formId}-password-error`;
  const confirmErrorId = `${formId}-confirm-error`;

  if (!token) {
    return (
      <main className="flex min-h-svh w-full items-center justify-center bg-muted/40 px-4 py-10">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle>Invitation link invalid</CardTitle>
            <CardDescription>
              This link is missing its invitation token. Ask your administrator for the full
              invitation link.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <MerchantButton asChild className="w-full">
              <Link to="/sign-in">Go to sign in</Link>
            </MerchantButton>
          </CardContent>
        </Card>
      </main>
    );
  }

  function validate(): boolean {
    const next: { password?: string; confirmPassword?: string } = {};
    const parsed = InviteAcceptRequestSchema.shape.password.safeParse(password);
    if (!parsed.success) {
      next.password = 'Password must be between 8 and 128 characters.';
    }
    if (confirmPassword !== password) {
      next.confirmPassword = 'Passwords do not match.';
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!validate()) {
      passwordRef.current?.focus();
      return;
    }
    setPending(true);
    try {
      await apiClient.post(
        '/auth/invite/accept',
        InviteAcceptRequestSchema.parse({ token, password }),
        { auth: 'none', schema: InviteAcceptResponseSchema },
      );
      setAccepted(true);
      toast.success('Password set. Sign in with your email and new password.');
    } catch (error) {
      const message =
        error instanceof ApiError && error.status === 401
          ? 'This invitation link is invalid, expired, or already used. Ask your administrator for a new invitation.'
          : 'Could not complete the invitation. Try again in a moment.';
      toast.error(message);
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="flex min-h-svh w-full items-center justify-center bg-muted/40 px-4 py-10">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex size-10 items-center justify-center rounded-xl border bg-card shadow-xs">
            <KeyRound aria-hidden="true" className="size-5" />
          </div>
          <h1 className="text-lg font-semibold tracking-tight">Merchant administration</h1>
          <p className="text-xs text-muted-foreground">Spareparts</p>
        </div>
        <Card>
          {accepted ? (
            <>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <CircleCheck aria-hidden="true" className="size-5 text-green-600" />
                  Invitation accepted
                </CardTitle>
                <CardDescription>
                  Your password is set. Sign in with your staff email and new password.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <MerchantButton asChild className="w-full">
                  <Link to="/sign-in">Continue to sign in</Link>
                </MerchantButton>
              </CardContent>
            </>
          ) : (
            <>
              <CardHeader>
                <CardTitle>Set your password</CardTitle>
                <CardDescription>
                  Choose a password to activate your staff account. You will use it to sign in with
                  your email.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form noValidate onSubmit={onSubmit} className="grid gap-4">
                  <FieldGroup>
                    <Field data-invalid={Boolean(errors.password)}>
                      <FieldLabel htmlFor={`${formId}-password`}>Password</FieldLabel>
                      <Input
                        ref={passwordRef}
                        id={`${formId}-password`}
                        type="password"
                        autoComplete="new-password"
                        aria-invalid={errors.password ? true : undefined}
                        aria-describedby={errors.password ? passwordErrorId : undefined}
                        disabled={pending}
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                      />
                      {errors.password ? (
                        <FieldDescription className="text-destructive" id={passwordErrorId}>
                          {errors.password}
                        </FieldDescription>
                      ) : null}
                    </Field>
                    <Field data-invalid={Boolean(errors.confirmPassword)}>
                      <FieldLabel htmlFor={`${formId}-confirm`}>Confirm password</FieldLabel>
                      <Input
                        id={`${formId}-confirm`}
                        type="password"
                        autoComplete="new-password"
                        aria-invalid={errors.confirmPassword ? true : undefined}
                        aria-describedby={errors.confirmPassword ? confirmErrorId : undefined}
                        disabled={pending}
                        value={confirmPassword}
                        onChange={(event) => setConfirmPassword(event.target.value)}
                      />
                      {errors.confirmPassword ? (
                        <FieldDescription className="text-destructive" id={confirmErrorId}>
                          {errors.confirmPassword}
                        </FieldDescription>
                      ) : null}
                    </Field>
                    <MerchantButton
                      type="submit"
                      className="w-full"
                      disabled={pending}
                      aria-busy={pending}
                    >
                      {pending ? 'Setting password…' : 'Set password'}
                    </MerchantButton>
                  </FieldGroup>
                </form>
              </CardContent>
            </>
          )}
        </Card>
      </div>
    </main>
  );
}
