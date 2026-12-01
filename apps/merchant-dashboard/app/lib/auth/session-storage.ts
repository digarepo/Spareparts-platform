const ACCESS_TOKEN_KEY = 'md.accessToken';
const REFRESH_TOKEN_KEY = 'md.refreshToken';

function storage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function getStoredAccessToken(): string | null {
  return storage()?.getItem(ACCESS_TOKEN_KEY) ?? null;
}

export function getStoredRefreshToken(): string | null {
  return storage()?.getItem(REFRESH_TOKEN_KEY) ?? null;
}

export function storeAuthTokens(tokens: { accessToken: string; refreshToken?: string }): void {
  const target = storage();
  if (!target) return;
  try {
    target.setItem(ACCESS_TOKEN_KEY, tokens.accessToken);
    if (tokens.refreshToken) target.setItem(REFRESH_TOKEN_KEY, tokens.refreshToken);
  } catch {
    return;
  }
}

export function clearStoredAuthTokens(): void {
  const target = storage();
  if (!target) return;
  try {
    target.removeItem(ACCESS_TOKEN_KEY);
    target.removeItem(REFRESH_TOKEN_KEY);
  } catch {
    return;
  }
}

/**
 * Expiry instant of the stored access token in epoch milliseconds.
 *
 * @returns The expiry instant in epoch milliseconds, or null.
 *
 * @remarks Returns null when the token is absent or malformed — callers
 * must then rely on the lazy 401 path rather than a scheduled expiry.
 */
export function storedAccessTokenExpiryMs(): number | null {
  const token = getStoredAccessToken();
  if (!token) return null;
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
