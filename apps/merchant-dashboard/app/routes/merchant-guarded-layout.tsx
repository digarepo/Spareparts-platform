/**
 * Applies fail-closed platform access guards to every inventory-backed admin route.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** the authoritative route inventory plus backend-resolved auth state.
 * - **Invariants:** deep links are evaluated before route content renders, unknown paths remain inside the guarded application boundary, and route errors replace content rather than leaking partial output.
 */

import { Outlet, useLocation } from 'react-router';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@spareparts/ui';
import { MerchantAppShell } from '../components/layout';
import {
  MerchantShellRouteErrorBoundary,
  ChangePasswordForm,
} from '../components/states';
import { RequireMerchantAccess, useMerchantAuth } from '../lib/auth';
import { findMerchantRouteByPathname, isMerchantPageRoute } from '../lib/navigation';

/**
 * Resolves the access requirement for the current path and guards the nested route outlet.
 *
 * @returns The guarded nested admin route outlet or a safe access state.
 *
 * @remarks
 * Redirect and unknown paths do not carry a resource-specific requirement, but they still
 * require an authenticated platform-scope identity through `RequireMerchantAccess`.
 */
export default function MerchantGuardedLayout() {
  const location = useLocation();
  const inventoryRoute = findMerchantRouteByPathname(location.pathname);
  const requirement =
    inventoryRoute && isMerchantPageRoute(inventoryRoute) ? inventoryRoute.access : undefined;

  return (
    <MerchantAppShell>
      <RequireMerchantAccess requirement={requirement}>
        <ForcedPasswordChangeGuard>
          <Outlet />
        </ForcedPasswordChangeGuard>
      </RequireMerchantAccess>
    </MerchantAppShell>
  );
}

/**
 * Blocks the shell until an administratively-issued credential is replaced.
 *
 * @param props - Guarded children rendered only when no forced change is pending.
 * @param props.children - Nested admin route content.
 * @returns The forced-change screen or the guarded children.
 *
 * @remarks
 * The server returns `mustChangePassword` in the auth validation response for
 * invited or reset credentials. Changing the password revokes every session,
 * so the form's success path signs the user out automatically.
 */
function ForcedPasswordChangeGuard({ children }: { children: React.ReactNode }) {
  const { state } = useMerchantAuth();
  if (state.status === 'authenticated' && state.user.mustChangePassword) {
    return (
      <div className="mx-auto flex min-h-[60vh] w-full max-w-lg items-center px-4 py-10">
        <Card className="w-full">
          <CardHeader>
            <CardTitle>Set a new password</CardTitle>
            <CardDescription>
              Your current password was issued by an administrator and must be replaced before
              you continue.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ChangePasswordForm />
          </CardContent>
        </Card>
      </div>
    );
  }
  return <>{children}</>;
}



/**
 * Renders safe route errors inside the existing shell without exposing partial route content.
 *
 * @param props - React Router error-boundary props.
 * @param props.error - The unhandled nested route error.
 * @returns The normalized shell-hosted route error state.
 */
export function ErrorBoundary({ error }: { error: unknown }) {
  return <MerchantShellRouteErrorBoundary error={error} />;
}
