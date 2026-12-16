import { describe, expect, it } from 'vitest';
import { AuthContextManager, type AuthContext } from './auth-context.extension';

describe('AuthContextManager async-local lifecycle', () => {
  it('clearing one branch neither disables future scopes nor erases a concurrent scope', async () => {
    const first: AuthContext = {
      accountId: 'account-first',
      identityId: 'identity-first',
      scope: 'platform',
    };
    const second: AuthContext = {
      accountId: 'account-second',
      identityId: 'identity-second',
      scope: 'tenant',
      tenantId: 'tenant-second',
    };

    let markSecondStarted: () => void = () => undefined;
    let releaseSecond: () => void = () => undefined;
    const secondStarted = new Promise<void>((resolve) => {
      markSecondStarted = resolve;
    });
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });

    const concurrent = AuthContextManager.withContext(second, async () => {
      markSecondStarted();
      await secondGate;
      return AuthContextManager.getContext();
    });
    await secondStarted;

    await AuthContextManager.withContext(first, async () => {
      expect(AuthContextManager.getContext()).toEqual(first);
      AuthContextManager.clearContext();
      expect(AuthContextManager.getContext()).toBeUndefined();
    });

    releaseSecond();
    expect(await concurrent).toEqual(second);

    const futureScope = await AuthContextManager.withContext(first, async () =>
      AuthContextManager.getContext(),
    );
    expect(futureScope).toEqual(first);
  });
});
