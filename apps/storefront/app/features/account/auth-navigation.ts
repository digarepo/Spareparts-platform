import { ROUTES } from '../../shell/nav';

export function safeInternalPath(
  value: string | null | undefined,
  fallback = ROUTES.account,
): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return fallback;
  return value;
}

export function signInPathFor(next?: string): string {
  if (!next) return ROUTES.account;
  return `${ROUTES.account}?next=${encodeURIComponent(next)}`;
}

export function signUpPathFor(next?: string): string {
  if (!next) return ROUTES.signUp;
  return `${ROUTES.signUp}?next=${encodeURIComponent(next)}`;
}
