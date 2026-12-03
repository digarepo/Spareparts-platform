export type MerchantAuthStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'unavailable';

export interface MerchantAuthUser {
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

export type MerchantAuthState =
  | { status: 'loading' }
  | { status: 'authenticated'; user: MerchantAuthUser }
  | { status: 'unauthenticated' }
  | { status: 'unavailable'; reason: string; correlationId?: string };

export interface MerchantAuthContextValue {
  state: MerchantAuthState;
  refreshAuth: () => Promise<void>;
  clearLocalSession: () => void;
}
