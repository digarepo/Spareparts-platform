const ACCESS_TOKEN_KEY = 'sf.accessToken';
const REFRESH_TOKEN_KEY = 'sf.refreshToken';

let activeAccessToken: string | null = null;
let credentialGeneration = 0;

function storage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function removeLegacyLocalAccessToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(ACCESS_TOKEN_KEY);
  } catch {
    return;
  }
}

export function getStoredAccessToken(): string | null {
  removeLegacyLocalAccessToken();
  return storage()?.getItem(ACCESS_TOKEN_KEY) ?? null;
}

export function getStoredRefreshToken(): string | null {
  return storage()?.getItem(REFRESH_TOKEN_KEY) ?? null;
}

export function storeCustomerAuthTokens(tokens: {
  accessToken: string;
  refreshToken: string;
}): void {
  removeLegacyLocalAccessToken();
  const target = storage();
  if (!target) return;
  try {
    target.setItem(ACCESS_TOKEN_KEY, tokens.accessToken);
    target.setItem(REFRESH_TOKEN_KEY, tokens.refreshToken);
  } catch {
    return;
  }
}

export function customerAuthCredentialGeneration(): number {
  return credentialGeneration;
}

export function clearStoredCustomerAuthTokens(): void {
  credentialGeneration += 1;
  removeLegacyLocalAccessToken();
  activeAccessToken = null;
  const target = storage();
  if (!target) return;
  try {
    target.removeItem(ACCESS_TOKEN_KEY);
    target.removeItem(REFRESH_TOKEN_KEY);
  } catch {
    return;
  }
}

export function activateCustomerAccessToken(token: string): void {
  if (typeof window === 'undefined') return;
  activeAccessToken = token;
}

export function deactivateCustomerAccessToken(expectedToken?: string): void {
  if (typeof window === 'undefined') return;
  if (expectedToken === undefined || activeAccessToken === expectedToken) {
    activeAccessToken = null;
  }
}

export function getActiveCustomerAccessToken(): string | null {
  if (typeof window === 'undefined') return null;
  return activeAccessToken;
}

export function accessTokenExpiryMs(token: string): number | null {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    const decoded = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as {
      exp?: number;
    };
    return typeof decoded.exp === 'number' ? decoded.exp * 1000 : null;
  } catch {
    return null;
  }
}

export function storedAccessTokenExpiryMs(): number | null {
  const token = getStoredAccessToken();
  return token ? accessTokenExpiryMs(token) : null;
}
