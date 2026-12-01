export type AdminAuthStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'unavailable';

export interface PlatformAuthUser {
  identityId: string;
  accountId: string;
  scope: string;
  tenantId?: string;
  roles: readonly string[];
  permissions: readonly string[];
  mustChangePassword?: boolean;
  mustEnrollMfa?: boolean;
  mustCompleteProfile?: boolean;
}

export type AdminAuthState =
  | { status: 'loading' }
  | { status: 'authenticated'; user: PlatformAuthUser }
  | { status: 'unauthenticated' }
  | { status: 'unavailable'; reason: string; correlationId?: string };

export interface AdminAuthContextValue {
  state: AdminAuthState;
  refreshAuth: () => Promise<void>;
  clearLocalSession: () => void;
}
