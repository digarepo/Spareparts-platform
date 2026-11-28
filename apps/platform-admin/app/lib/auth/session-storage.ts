const ACCESS_TOKEN_KEY = 'pa.accessToken';
const REFRESH_TOKEN_KEY = 'pa.refreshToken';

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
