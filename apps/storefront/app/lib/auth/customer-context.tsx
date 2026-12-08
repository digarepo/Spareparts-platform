import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { setApiUnauthorizedRecoveryHandler } from '../api';
import {
  loginCustomer,
  logoutCustomer,
  persistCustomerAuthResponse,
  refreshCustomerSession,
  registerCustomer,
  resolveCustomerSession,
  type CustomerSessionProof,
} from './customer-auth';
import { clearCustomerSessionState, customerSessionExpiryMs } from './session-storage';

/**
 * Optional customer auth (STOREUI12-005, cookie-transport posture).
 *
 * @remarks
 * - Guests are first-class: browsing, cart, and checkout never require
 *   an account.
 * - Signing in upgrades the session for account benefits (order history,
 *   saved details) only.
 * - Credentials live in HttpOnly cookies; this provider only tracks
 *   non-secret session metadata (expiry instant, identity labels) and
 *   never persists tokens anywhere.
 */

export type CustomerAuthStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'unavailable';

export interface CustomerSession extends CustomerSessionProof {
  label?: string;
}

interface CustomerContextValue {
  status: CustomerAuthStatus;
  session: CustomerSession | null;
  isAuthenticated: boolean;
  isResolving: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (
    email: string,
    password: string,
    profile?: { displayName?: string; phone?: string },
  ) => Promise<void>;
  signOut: () => Promise<void>;
  retryAuthResolution: () => Promise<void>;
  setEmailVerificationState: (emailVerified: boolean) => void;
}

interface CustomerAuthState {
  status: CustomerAuthStatus;
  session: CustomerSession | null;
}

const CustomerContext = createContext<CustomerContextValue | null>(null);

export function clearCustomerPrivateQueries(queryClient: QueryClient): void {
  queryClient.removeQueries({
    predicate: (query) =>
      query.queryKey[0] === 'sf' &&
      (query.queryKey[1] === 'orders' ||
        query.queryKey[1] === 'order' ||
        query.queryKey[1] === 'notifications' ||
        query.queryKey[1] === 'customer-profile' ||
        query.queryKey[1] === 'customer-addresses'),
  });
}

export function CustomerProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<CustomerAuthState>({ status: 'loading', session: null });
  const accountIdRef = useRef<string | null>(null);

  const applyAuthenticatedProof = useCallback(
    (proof: CustomerSessionProof, label?: string) => {
      const previousAccountId = accountIdRef.current;
      if (previousAccountId && previousAccountId !== proof.accountId) {
        clearCustomerPrivateQueries(queryClient);
      }
      accountIdRef.current = proof.accountId;
      setState((current) => ({
        status: 'authenticated',
        session: {
          ...proof,
          emailVerified:
            proof.emailVerified ??
            (current.session?.accountId === proof.accountId
              ? current.session.emailVerified
              : undefined),
          label:
            label ??
            proof.email ??
            (current.session?.accountId === proof.accountId ? current.session.label : undefined),
        },
      }));
    },
    [queryClient],
  );

  const clearLocalSession = useCallback(() => {
    clearCustomerSessionState();
    accountIdRef.current = null;
    clearCustomerPrivateQueries(queryClient);
    setState({ status: 'unauthenticated', session: null });
  }, [queryClient]);

  const markAuthUnavailable = useCallback(() => {
    accountIdRef.current = null;
    clearCustomerPrivateQueries(queryClient);
    setState({ status: 'unavailable', session: null });
  }, [queryClient]);

  const completeAuthentication = useCallback(
    (response: Parameters<typeof persistCustomerAuthResponse>[0], email: string) => {
      clearCustomerPrivateQueries(queryClient);
      applyAuthenticatedProof(persistCustomerAuthResponse(response), email);
    },
    [applyAuthenticatedProof, queryClient],
  );

  const signIn = useCallback(
    async (email: string, password: string) => {
      completeAuthentication(await loginCustomer(email, password), email);
    },
    [completeAuthentication],
  );

  const signUp = useCallback(
    async (email: string, password: string, profile?: { displayName?: string; phone?: string }) => {
      completeAuthentication(await registerCustomer(email, password, profile), email);
    },
    [completeAuthentication],
  );

  const applyResolution = useCallback(
    (resolution: Awaited<ReturnType<typeof resolveCustomerSession>>) => {
      if (resolution.status === 'authenticated') {
        applyAuthenticatedProof(resolution.proof);
      } else if (resolution.status === 'unavailable') {
        markAuthUnavailable();
      } else {
        clearLocalSession();
      }
    },
    [applyAuthenticatedProof, clearLocalSession, markAuthUnavailable],
  );

  const resolveAuth = useCallback(async () => {
    setState((current) =>
      current.status === 'authenticated' ? current : { status: 'loading', session: null },
    );
    try {
      applyResolution(await resolveCustomerSession());
    } catch {
      markAuthUnavailable();
    }
  }, [applyResolution, markAuthUnavailable]);

  useEffect(() => {
    const controller = new AbortController();
    void resolveCustomerSession(controller.signal)
      .then((resolution) => {
        if (!controller.signal.aborted) applyResolution(resolution);
      })
      .catch(() => {
        if (!controller.signal.aborted) markAuthUnavailable();
      });
    return () => controller.abort();
  }, [applyResolution, markAuthUnavailable]);

  const refreshSession = useCallback(async () => {
    const result = await refreshCustomerSession();
    if (result.status === 'refreshed') {
      applyAuthenticatedProof(persistCustomerAuthResponse(result.response));
    } else if (result.status === 'unauthenticated') {
      clearLocalSession();
    } else {
      const expiryMs = customerSessionExpiryMs();
      if (expiryMs === null || expiryMs <= Date.now() + 5_000) markAuthUnavailable();
    }
    return result;
  }, [applyAuthenticatedProof, clearLocalSession, markAuthUnavailable]);

  useEffect(() => {
    if (state.status !== 'authenticated') return;
    const expiryMs = state.session?.accessTokenExpiresAtMs ?? customerSessionExpiryMs();
    if (expiryMs === null) return;
    const delay = Math.max(0, expiryMs - Date.now() - 30_000);
    const timer = window.setTimeout(() => {
      void refreshSession();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [state.status, state.session?.accessTokenExpiresAtMs, refreshSession]);

  useEffect(
    () =>
      setApiUnauthorizedRecoveryHandler(async () => {
        const result = await refreshCustomerSession();
        if (result.status === 'refreshed') {
          applyAuthenticatedProof(persistCustomerAuthResponse(result.response));
          return 'refreshed' as const;
        }
        if (result.status === 'unauthenticated') {
          clearLocalSession();
          return 'cleared' as const;
        }
        markAuthUnavailable();
        return 'unavailable' as const;
      }),
    [applyAuthenticatedProof, clearLocalSession, markAuthUnavailable],
  );

  const signOut = useCallback(async () => {
    // The server revokes the refresh-token family and expires the cookie
    // jar; HttpOnly cookies cannot be cleared from JavaScript at all.
    await logoutCustomer();
    clearLocalSession();
  }, [clearLocalSession]);

  const setEmailVerificationState = useCallback((emailVerified: boolean) => {
    setState((current) =>
      current.session ? { ...current, session: { ...current.session, emailVerified } } : current,
    );
  }, []);

  const value = useMemo<CustomerContextValue>(
    () => ({
      status: state.status,
      session: state.session,
      isAuthenticated: state.status === 'authenticated' && state.session !== null,
      isResolving: state.status === 'loading',
      signIn,
      signUp,
      signOut,
      retryAuthResolution: resolveAuth,
      setEmailVerificationState,
    }),
    [state, signIn, signUp, signOut, resolveAuth, setEmailVerificationState],
  );

  return <CustomerContext.Provider value={value}>{children}</CustomerContext.Provider>;
}

export function useCustomer(): CustomerContextValue {
  const ctx = useContext(CustomerContext);
  if (!ctx) throw new Error('useCustomer must be used within CustomerProvider');
  return ctx;
}
