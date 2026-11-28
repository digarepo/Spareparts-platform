import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import { PlatformAuthContext } from './platform-auth-context';
import { resolvePlatformAuth } from './resolve-platform-auth';
import { clearStoredAuthTokens } from './session-storage';
import type { AdminAuthContextValue, AdminAuthState } from './types';

export function PlatformAuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AdminAuthState>({ status: 'loading' });

  const refreshAuth = useCallback(async () => {
    setState({ status: 'loading' });
    setState(await resolvePlatformAuth());
  }, []);

  const clearLocalSession = useCallback(() => {
    clearStoredAuthTokens();
    setState({ status: 'unauthenticated' });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void resolvePlatformAuth(controller.signal).then((nextState) => {
      if (!controller.signal.aborted) setState(nextState);
    });
    return () => controller.abort();
  }, []);

  const value = useMemo<AdminAuthContextValue>(
    () => ({ state, refreshAuth, clearLocalSession }),
    [state, refreshAuth, clearLocalSession],
  );

  return <PlatformAuthContext.Provider value={value}>{children}</PlatformAuthContext.Provider>;
}
