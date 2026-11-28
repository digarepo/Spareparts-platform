import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import { PlatformAuthContext } from './platform-auth-context';
import { resolvePlatformAuth } from './resolve-platform-auth';
import { clearStoredAuthTokens } from './session-storage';
import type { AdminAuthContextValue, AdminAuthState } from './types';

export function PlatformAuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AdminAuthState>({ status: 'loading' });

  const applyAuthState = useCallback(
    (nextState: AdminAuthState) => {
      if (nextState.status === 'unauthenticated') queryClient.clear();
      setState(nextState);
    },
    [queryClient],
  );

  const refreshAuth = useCallback(async () => {
    setState({ status: 'loading' });
    applyAuthState(await resolvePlatformAuth());
  }, [applyAuthState]);

  const clearLocalSession = useCallback(() => {
    clearStoredAuthTokens();
    queryClient.clear();
    setState({ status: 'unauthenticated' });
  }, [queryClient]);

  useEffect(() => {
    const controller = new AbortController();
    void resolvePlatformAuth(controller.signal).then((nextState) => {
      if (!controller.signal.aborted) applyAuthState(nextState);
    });
    return () => controller.abort();
  }, [applyAuthState]);

  const value = useMemo<AdminAuthContextValue>(
    () => ({ state, refreshAuth, clearLocalSession }),
    [state, refreshAuth, clearLocalSession],
  );

  return <PlatformAuthContext.Provider value={value}>{children}</PlatformAuthContext.Provider>;
}
