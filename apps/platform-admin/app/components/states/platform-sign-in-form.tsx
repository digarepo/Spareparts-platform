import { useId, useState, type FormEvent, type ReactNode } from 'react';

import { AuthResponseSchema } from '@spareparts/contracts/iam';
import { Button } from '@spareparts/ui/components/ui/button';
import { Input } from '@spareparts/ui/components/ui/input';
import { Label } from '@spareparts/ui/components/ui/label';

import { apiClient, ApiError, ContractValidationError } from '../../lib/api';
import { usePlatformAuth } from '../../lib/auth/platform-auth-context';
import { storeAuthTokens } from '../../lib/auth/session-storage';

function signInErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'The email or password is incorrect.';
    if (error.code === 'NETWORK_ERROR')
      return 'The API is unreachable. Start the local API and try again.';
  }
  if (error instanceof ContractValidationError) {
    return 'The API returned an unexpected authentication response.';
  }
  return 'Sign-in failed. Try again.';
}

/** Authenticates a real platform account through the backend IAM boundary. */
export function PlatformSignInForm({ developmentAction }: { developmentAction?: ReactNode }) {
  const { refreshAuth } = usePlatformAuth();
  const formId = useId();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setErrorMessage(undefined);

    try {
      const response = await apiClient.post(
        '/auth/login',
        { email: email.trim().toLowerCase(), password, scopeCode: 'platform' },
        { auth: 'none', schema: AuthResponseSchema },
      );
      storeAuthTokens({
        accessToken: response.accessToken,
        refreshToken: response.refreshToken,
      });
      await refreshAuth();
    } catch (error) {
      setErrorMessage(signInErrorMessage(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="w-full space-y-4">
      <div className="grid gap-4">
        <div className="space-y-2">
          <Label htmlFor={`${formId}-email`}>Work email</Label>
          <Input
            id={`${formId}-email`}
            name="email"
            type="email"
            autoCapitalize="none"
            autoComplete="username"
            autoCorrect="off"
            inputMode="email"
            spellCheck={false}
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="min-h-11 sm:min-h-7"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${formId}-password`}>Password</Label>
          <Input
            id={`${formId}-password`}
            name="password"
            type="password"
            autoComplete="current-password"
            required
            minLength={8}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="min-h-11 sm:min-h-7"
          />
        </div>
      </div>

      {errorMessage ? (
        <p role="alert" className="text-xs leading-5 text-destructive">
          {errorMessage}
        </p>
      ) : null}

      <div className="flex flex-col gap-3">
        <Button type="submit" disabled={pending} className="min-h-11 sm:min-h-7 w-full">
          {pending ? 'Signing in…' : 'Sign in'}
        </Button>
        {developmentAction}
      </div>
    </form>
  );
}
