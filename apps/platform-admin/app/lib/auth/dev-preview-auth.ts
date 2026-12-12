/**
 * Provides an explicit development-only UI preview identity for visual review.
 *
 * @remarks
 * - **Scope:** local development only.
 * - **Authority:** no backend authority; the identity is an obvious mock used solely to exercise client-side guard and layout behavior.
 * - **Invariants:** preview mode is unavailable in production builds, never represents a real account, and does not bypass backend authorization for real API data.
 */

import { ADMIN_RESOURCES, permissionCodeFor } from './permissions';
import type { AdminAuthState, PlatformAuthUser } from './types';

/** Session-token sentinel that is recognized only in development builds. */
export const ADMIN_DEV_PREVIEW_ACCESS_TOKEN = 'dev-preview-platform-access';

/** Obviously non-production identity identifier for the local UI preview user. */
export const ADMIN_DEV_PREVIEW_IDENTITY_ID = 'dev-preview-platform-identity';

/** Obviously non-production account identifier for the local UI preview user. */
export const ADMIN_DEV_PREVIEW_ACCOUNT_ID = 'dev-preview-platform-account';

/**
 * Determines whether the development UI preview capability is available.
 *
 * @returns `true` only when the application is running in a development build.
 */
export function isAdminAuthPreviewEnabled(): boolean {
  return import.meta.env.DEV;
}

/**
 * Determines whether a stored token is the development-only preview sentinel.
 *
 * @param token - Candidate access token read from local session storage.
 * @returns `true` only for the exact sentinel in a development build.
 */
export function isAdminDevPreviewAccessToken(token: string | null | undefined): boolean {
  return isAdminAuthPreviewEnabled() && token === ADMIN_DEV_PREVIEW_ACCESS_TOKEN;
}

/**
 * Determines whether an authenticated user object is the local development preview user.
 *
 * @param user - Authenticated user object to inspect.
 * @returns `true` when the user is the explicit development preview identity.
 */
export function isAdminDevPreviewUser(user: PlatformAuthUser): boolean {
  return (
    isAdminAuthPreviewEnabled() &&
    user.identityId === ADMIN_DEV_PREVIEW_IDENTITY_ID &&
    user.accountId === ADMIN_DEV_PREVIEW_ACCOUNT_ID
  );
}

/**
 * Creates the explicit mock platform-auth state used for local visual review.
 *
 * @returns An authenticated platform-scope state containing every admin view and action permission.
 *
 * @remarks
 * The identity, account, role, and permission values are deliberately non-sensitive and
 * recognizable as preview data. This state exercises the same client-side guard path as a
 * real authenticated identity rather than excluding routes from protection.
 */
export function createAdminDevPreviewAuthState(): AdminAuthState {
  return {
    status: 'authenticated',
    user: {
      identityId: ADMIN_DEV_PREVIEW_IDENTITY_ID,
      accountId: ADMIN_DEV_PREVIEW_ACCOUNT_ID,
      scope: 'platform',
      roles: ['dev-preview-platform-admin'],
      permissions: ADMIN_RESOURCES.flatMap((resource) => [
        permissionCodeFor('view', resource),
        permissionCodeFor('act', resource),
      ]),
    },
  };
}
