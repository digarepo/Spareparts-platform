import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { addApiUnauthorizedHandler } from '../api';
import { scheduleMerchantQueryCacheClear } from '../query/query-client';
import { MerchantAuthContext } from './merchant-auth-context';
import { resolveMerchantAuth } from './resolve-merchant-auth';
import { clearStoredAuthTokens, storedAccessTokenExpiryMs } from './session-storage';
import type { MerchantAuthContextValue, MerchantAuthState } from './types';

export function MerchantAuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<MerchantAuthState>({ status: 'loading' });
  const refreshPromiseRef = useRef<Promise<void> | null>(null);

  const applyAuthState = useCallback(
    (nextState: MerchantAuthState) => {
      if (nextState.status === 'unauthenticated') scheduleMerchantQueryCacheClear(queryClient);
      setState(nextState);
    },
    [queryClient],
  );

  const refreshAuth = useCallback(() => {
    if (!refreshPromiseRef.current) {
      setState({ status: 'loading' });
      refreshPromiseRef.current = resolveMerchantAuth()
        .then(applyAuthState)
        .finally(() => {
          refreshPromiseRef.current = null;
        });
    }
    return refreshPromiseRef.current;
  }, [applyAuthState]);

  const clearLocalSession = useCallback(() => {
    clearStoredAuthTokens();
    scheduleMerchantQueryCacheClear(queryClient);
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
    void resolveMerchantAuth(controller.signal).then((nextState) => {
      if (!controller.signal.aborted) applyAuthState(nextState);
    });
    return () => controller.abort();
  }, [applyAuthState]);

  // Proactive session expiry: rather than waiting for the next request to
  // hit a 401, schedule re-validation at the access token's expiry. A live
  // refresh token silently renews; a dead one resolves to unauthenticated
  // and the guarded layout redirects to sign-in without user interaction.
  useEffect(() => {
    if (state.status !== 'authenticated') return;
    const expiryMs = storedAccessTokenExpiryMs();
    if (expiryMs === null) return;
    const delay = Math.max(0, expiryMs - Date.now() - 5000);
    const timer = window.setTimeout(() => {
      void refreshAuth();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [state, refreshAuth]);

  const value = useMemo<MerchantAuthContextValue>(
    () => ({ state, refreshAuth, clearLocalSession }),
    [state, refreshAuth, clearLocalSession],
  );

  return <MerchantAuthContext.Provider value={value}>{children}</MerchantAuthContext.Provider>;
}
