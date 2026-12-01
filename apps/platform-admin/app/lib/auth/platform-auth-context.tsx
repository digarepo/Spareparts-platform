import { createContext, useContext } from 'react';

import type { AdminAuthContextValue } from './types';

export const PlatformAuthContext = createContext<AdminAuthContextValue | null>(null);

export function usePlatformAuth(): AdminAuthContextValue {
  const context = useContext(PlatformAuthContext);
  if (!context) throw new Error('usePlatformAuth must be used within PlatformAuthProvider');
  return context;
}
