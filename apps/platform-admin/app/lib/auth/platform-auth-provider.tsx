import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { addApiUnauthorizedHandler } from '../api';
import { scheduleAdminQueryCacheClear } from '../query/query-client';
import { PlatformAuthContext } from './platform-auth-context';
import { resolvePlatformAuth } from './resolve-platform-auth';
import { clearStoredAuthTokens } from './session-storage';
import type { AdminAuthContextValue, AdminAuthState } from './types';

export function PlatformAuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AdminAuthState>({ status: 'loading' });
  const refreshPromiseRef = useRef<Promise<void> | null>(null);

  const applyAuthState = useCallback(
    (nextState: AdminAuthState) => {
      if (nextState.status === 'unauthenticated') scheduleAdminQueryCacheClear(queryClient);
      setState(nextState);
    },
    [queryClient],
  );

  const refreshAuth = useCallback(() => {
    if (!refreshPromiseRef.current) {
      setState({ status: 'loading' });
      refreshPromiseRef.current = resolvePlatformAuth()
        .then(applyAuthState)
        .finally(() => {
          refreshPromiseRef.current = null;
        });
    }
    return refreshPromiseRef.current;
  }, [applyAuthState]);

  const clearLocalSession = useCallback(() => {
    clearStoredAuthTokens();
    scheduleAdminQueryCacheClear(queryClient);
    setState({ status: 'unauthenticated' });
  }, [queryClient]);

  useEffect(
    () =>
      addApiUnauthorizedHandler(() => {
        void refreshAuth();
      }),
    [refreshAuth],
  );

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
