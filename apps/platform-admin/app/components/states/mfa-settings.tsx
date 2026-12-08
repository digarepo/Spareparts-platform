import { useId, useRef, useState, type FormEvent } from 'react';
import { Check, Copy, LoaderCircle } from 'lucide-react';
import { toast } from 'sonner';

import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';
import { Input } from '@spareparts/ui/components/ui/input';
import { Field, FieldGroup, FieldLabel } from '@spareparts/ui/components/ui/field';
import { Separator } from '@spareparts/ui/components/ui/separator';

import { ApiError } from '../../lib/api';
import {
  useMfaDisableMutation,
  useMfaEnrollmentConfirmMutation,
  useMfaEnrollmentStartMutation,
} from '../../lib/profile';
import type { MfaStatus } from '@spareparts/contracts/admin';
import { AdminButton } from '@/components/page/admin-button';

type Step =
  | { kind: 'idle' }
  | { kind: 'enrolling'; secret: string; otpauthUri: string }
  | { kind: 'recovery'; codes: string[] }
  | { kind: 'disabling' };

function mfaErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 400)
      return 'That code did not work. Check your authenticator and try again.';
    if (error.code === 'NETWORK_ERROR')
      return 'We couldn’t connect. Check your connection and try again.';
  }
  return 'Something went wrong. Try again.';
}

const AUTHENTICATOR_GUIDES: ReadonlyArray<{ app: string; steps: string[] }> = [
  {
    app: '1Password',
    steps: [
      'Open your Spareparts login item (or create one).',
      'Choose Edit, then Add One-Time Password.',
      'Paste the setup key shown above, then save.',
    ],
  },
  {
    app: 'Microsoft Authenticator',
    steps: [
      'Open the app and tap Add account, then Work or school account or Other.',
      'Choose Enter code manually.',
      'Paste the setup key and an account name, then finish.',
    ],
  },
  {
    app: 'Google Authenticator',
    steps: [
      'Open the app and tap the + button.',
      'Choose Enter a setup key.',
      'Type an account name, paste the setup key, then tap Add.',
    ],
  },
  {
    app: 'macOS Passwords (iCloud Keychain)',
    steps: [
      'Open Passwords in System Settings or Safari Settings.',
      'Open your Spareparts login, choose Edit, then Set Up Verification Code.',
      'Choose Enter Setup Key and paste the key shown above.',
    ],
  },
  {
    app: 'Authy',
    steps: [
      'Open the app and tap + to add an account.',
      'Choose Enter key manually.',
      'Paste the setup key, pick a name and icon, then save.',
    ],
  },
];

/**
 * On-demand authenticator setup instructions for the most common TOTP apps.
 *
 * @remarks A native `details` disclosure keeps the guide out of the way
 * until needed; screen readers announce it as expandable content.
 */
function AuthenticatorGuide() {
  return (
    <details className="rounded-md border bg-muted/30 px-3 py-2 text-xs">
      <summary className="cursor-pointer font-medium">Show me how for my authenticator app</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {AUTHENTICATOR_GUIDES.map((guide) => (
          <div key={guide.app}>
            <p className="text-sm font-medium">{guide.app}</p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-muted-foreground">
              {guide.steps.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ol>
          </div>
        ))}
      </div>
    </details>
  );
}

/**
 * Self-service MFA lifecycle for the signed-in staff member.
 *
 * @remarks
 * The TOTP secret and recovery codes are each rendered exactly once inside
 * this card; the server stores only the shared secret plus code hashes.
 */
export function MfaSettings({ mfa, onEnrolled }: { mfa: MfaStatus; onEnrolled?: () => void }) {
  const formId = useId();
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const [code, setCode] = useState('');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  const startMutation = useMfaEnrollmentStartMutation();
  const confirmMutation = useMfaEnrollmentConfirmMutation();
  const disableMutation = useMfaDisableMutation();
  const pending = startMutation.isPending || confirmMutation.isPending || disableMutation.isPending;

  async function onStart() {
    try {
      const enrollment = await startMutation.mutateAsync();
      setStep({ kind: 'enrolling', secret: enrollment.secret, otpauthUri: enrollment.otpauthUri });
      setCode('');
      setTimeout(() => codeRef.current?.focus(), 0);
    } catch (error) {
      toast.error(mfaErrorMessage(error));
    }
  }

  async function onConfirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!/^\d{6}$/.test(code.replace(/\s+/g, ''))) {
      toast.error('Enter the 6-digit code from your authenticator app.');
      codeRef.current?.focus();
      return;
    }
    try {
      const result = await confirmMutation.mutateAsync(code.replace(/\s+/g, ''));
      setStep({ kind: 'recovery', codes: result.recoveryCodes });
      toast.success('Multi-factor authentication is enabled.');
    } catch (error) {
      toast.error(mfaErrorMessage(error));
    }
  }

  async function onDisable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (code.trim().length < 6) {
      toast.error('Enter an authenticator or recovery code to disable MFA.');
      codeRef.current?.focus();
      return;
    }
    try {
      await disableMutation.mutateAsync(code.trim());
      setStep({ kind: 'idle' });
      setCode('');
      toast.success('Multi-factor authentication is disabled.');
    } catch (error) {
      toast.error(mfaErrorMessage(error));
    }
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge variant={mfa.enabled ? 'success' : 'neutral'}>
          {mfa.enabled ? 'Enabled' : 'Not enabled'}
        </Badge>
        {mfa.enabled && mfa.confirmedAt ? (
          <p className="text-xs text-muted-foreground">
            Enabled <ActivityTimestamp value={mfa.confirmedAt} />
          </p>
        ) : null}
      </div>

      {mfa.enabled ? (
        <p className="text-xs leading-5 text-muted-foreground">
          Sign-in requires your password plus a code from your authenticator app.{' '}
          {mfa.recoveryCodesRemaining} recovery{' '}
          {mfa.recoveryCodesRemaining === 1 ? 'code' : 'codes'} remaining.
        </p>
      ) : (
        <p className="text-xs leading-5 text-muted-foreground">
          Add a verification step at sign-in using an authenticator app such as 1Password, Authy, or
          Google Authenticator.
        </p>
      )}

      {step.kind === 'enrolling' ? (
        <>
          <Separator />
          <form noValidate onSubmit={onConfirm} className="grid gap-3">
            <FieldGroup>
              <div className="grid gap-1.5">
                <p className="text-sm font-medium">1. Add this key to your authenticator app</p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 rounded-md border bg-muted/40 px-3 py-2 text-xs break-all">
                    {step.secret}
                  </code>
                  <AdminButton
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="Copy setup key"
                    onClick={() => {
                      void navigator.clipboard?.writeText(step.secret);
                      toast.success('Setup key copied.');
                    }}
                  >
                    <Copy aria-hidden="true" />
                  </AdminButton>
                </div>
                <p className="text-xs text-muted-foreground break-all">
                  Or paste this link: {step.otpauthUri}
                </p>
                <AuthenticatorGuide />
              </div>
              <Field>
                <FieldLabel htmlFor={`${formId}-confirm`}>
                  2. Enter the 6-digit code it shows
                </FieldLabel>
                <Input
                  ref={codeRef}
                  id={`${formId}-confirm`}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  disabled={pending}
                  placeholder="000000"
                  className="min-h-11 tracking-[0.35em]"
                />
              </Field>
              <div className="flex flex-wrap gap-2">
                <AdminButton type="submit" disabled={pending} aria-busy={pending}>
                  {pending ? (
                    <LoaderCircle
                      aria-hidden="true"
                      className="animate-spin motion-reduce:animate-none"
                    />
                  ) : null}
                  Enable MFA
                </AdminButton>
                <AdminButton
                  type="button"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => {
                    setStep({ kind: 'idle' });
                    setCode('');
                  }}
                  className="min-h-11 sm:min-h-8"
                >
                  Cancel
                </AdminButton>
              </div>
            </FieldGroup>
          </form>
        </>
      ) : null}

      {step.kind === 'recovery' ? (
        <>
          <Separator />
          <div className="grid gap-2">
            <p className="text-sm font-medium">Save your recovery codes</p>
            <p className="text-xs leading-5 text-muted-foreground">
              Each code works once if you lose your authenticator. They are shown only now and
              cannot be retrieved later.
            </p>
            <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {step.codes.map((recovery) => (
                <li
                  key={recovery}
                  className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs"
                >
                  <span>{recovery}</span>
                  <AdminButton
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Copy recovery code ${recovery}`}
                    onClick={() => {
                      void navigator.clipboard?.writeText(recovery);
                      setCopiedCode(recovery);
                      toast.success('Recovery code copied.');
                    }}
                  >
                    {copiedCode === recovery ? (
                      <Check aria-hidden="true" />
                    ) : (
                      <Copy aria-hidden="true" />
                    )}
                  </AdminButton>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-2">
              <AdminButton
                type="button"
                variant="outline"
                onClick={() => {
                  void navigator.clipboard?.writeText(step.codes.join('\n'));
                  toast.success('All recovery codes copied.');
                }}
              >
                <Copy aria-hidden="true" />
                Copy all codes
              </AdminButton>
            </div>
            <details className="rounded-md border bg-muted/30 px-3 py-2 text-xs">
              <summary className="cursor-pointer font-medium">How to save these codes</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
                <li>
                  Store them in your password manager as a secure note, or paste them into the same
                  login entry as your authenticator setup.
                </li>
                <li>They also work printed and kept somewhere physically safe.</li>
                <li>Each code works exactly once. Generating new codes replaces the old set.</li>
                <li>
                  Without these, losing your authenticator means an administrator must reset MFA on
                  your account.
                </li>
              </ul>
            </details>
            <div>
              <AdminButton
                type="button"
                variant="outline"
                onClick={() => {
                  setStep({ kind: 'idle' });
                  onEnrolled?.();
                }}
                className="min-h-11 sm:min-h-8"
              >
                Done
              </AdminButton>
            </div>
          </div>
        </>
      ) : null}

      {step.kind === 'disabling' ? (
        <>
          <Separator />
          <form noValidate onSubmit={onDisable} className="grid gap-3">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor={`${formId}-disable`}>
                  Authenticator or recovery code
                </FieldLabel>
                <Input
                  ref={codeRef}
                  id={`${formId}-disable`}
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  disabled={pending}
                  className="min-h-11"
                />
                <p className="text-xs text-muted-foreground">
                  Disabling MFA removes the extra verification step from sign-in.
                </p>
              </Field>
              <div className="flex flex-wrap gap-2">
                <AdminButton
                  type="submit"
                  variant="destructive"
                  disabled={pending}
                  aria-busy={pending}
                >
                  Disable MFA
                </AdminButton>
                <AdminButton
                  type="button"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => {
                    setStep({ kind: 'idle' });
                    setCode('');
                  }}
                  className="min-h-11 sm:min-h-8"
                >
                  Cancel
                </AdminButton>
              </div>
            </FieldGroup>
          </form>
        </>
      ) : null}

      {step.kind === 'idle' ? (
        <div>
          {mfa.enabled ? (
            <AdminButton
              type="button"
              variant="outline"
              onClick={() => {
                setStep({ kind: 'disabling' });
                setCode('');
                setTimeout(() => codeRef.current?.focus(), 0);
              }}
              className="min-h-11 sm:min-h-8"
            >
              Disable MFA
            </AdminButton>
          ) : (
            <AdminButton type="button" onClick={onStart} disabled={pending} aria-busy={pending}>
              {pending ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : null}
              Set up MFA
            </AdminButton>
          )}
        </div>
      ) : null}
    </div>
  );
}
