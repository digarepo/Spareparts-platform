/**
 * Applies fail-closed platform access guards to every inventory-backed admin route.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** the authoritative route inventory plus backend-resolved auth state.
 * - **Invariants:** deep links are evaluated before route content renders, unknown paths remain inside the guarded application boundary, and route errors replace content rather than leaking partial output.
 */

import { Outlet, useLocation } from 'react-router';

import { AdminAppShell } from '../components/layout';
import { AdminShellRouteErrorBoundary } from '../components/states';
import { RequirePlatformAccess } from '../lib/auth';
import { findAdminRouteByPathname, isAdminPageRoute } from '../lib/navigation';

/**
 * Resolves the access requirement for the current path and guards the nested route outlet.
 *
 * @returns The guarded nested admin route outlet or a safe access state.
 *
 * @remarks
 * Redirect and unknown paths do not carry a resource-specific requirement, but they still
 * require an authenticated platform-scope identity through `RequirePlatformAccess`.
 */
export default function AdminGuardedLayout() {
  const location = useLocation();
  const inventoryRoute = findAdminRouteByPathname(location.pathname);
  const requirement =
    inventoryRoute && isAdminPageRoute(inventoryRoute) ? inventoryRoute.access : undefined;

  return (
    <AdminAppShell>
      <RequirePlatformAccess requirement={requirement}>
        <Outlet />
      </RequirePlatformAccess>
    </AdminAppShell>
  );
}

/**
 * Renders safe route errors inside the existing shell without exposing partial route content.
 *
 * @param props - React Router error-boundary props.
 * @param props.error - The unhandled nested route error.
 * @returns The normalized shell-hosted route error state.
 */
export function ErrorBoundary({ error }: { error: unknown }) {
  return <AdminShellRouteErrorBoundary error={error} />;
}
