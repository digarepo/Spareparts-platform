import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { api, getStoredAccessToken, setStoredAccessToken } from '../api';

/**
 * Optional customer auth (STOREUI12-005).
 *
 * @remarks
 * - Guests are first-class: browsing, cart, and checkout never require
 *   an account.
 * - Signing in upgrades the session for account benefits (order history,
 *   saved details) only.
 */

export interface CustomerSession {
  accessToken: string;
  /** Best-effort display name/email decoded from the JWT payload. */
  label?: string;
}

interface CustomerContextValue {
  session: CustomerSession | null;
  isAuthenticated: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => void;
}

const CustomerContext = createContext<CustomerContextValue | null>(null);

function decodeJwtLabel(token: string): string | undefined {
  try {
    const payload = token.split('.')[1];
    if (!payload) return undefined;
    const decoded = JSON.parse(
      atob(payload.replace(/-/g, '+').replace(/_/g, '/')),
    ) as Record<string, unknown>;
    return (decoded.email as string) ?? (decoded.sub as string) ?? undefined;
  } catch {
    return undefined;
  }
}

export function CustomerProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<CustomerSession | null>(() => {
    const token = getStoredAccessToken();
    return token
      ? { accessToken: token, label: decodeJwtLabel(token) }
      : null;
  });

  const signIn = useCallback(async (email: string, password: string) => {
    const response = await api.post<{ accessToken: string }>(
      '/auth/login',
      { email, password, scopeCode: 'customer' },
      { actorKind: 'anonymous' },
    );
    const token = response.accessToken;
    setStoredAccessToken(token);
    setSession({ accessToken: token, label: decodeJwtLabel(token) ?? email });
  }, []);

  const signOut = useCallback(() => {
    const token = getStoredAccessToken();
    if (token) {
      void api
        .post('/auth/logout', undefined, { accessToken: token })
        .catch(() => undefined);
    }
    setStoredAccessToken(null);
    setSession(null);
  }, []);

  const value = useMemo<CustomerContextValue>(
    () => ({
      session,
      isAuthenticated: session !== null,
      signIn,
      signOut,
    }),
    [session, signIn, signOut],
  );

  return (
    <CustomerContext.Provider value={value}>
      {children}
    </CustomerContext.Provider>
  );
}

export function useCustomer(): CustomerContextValue {
  const ctx = useContext(CustomerContext);
  if (!ctx) throw new Error('useCustomer must be used within CustomerProvider');
  return ctx;
}
