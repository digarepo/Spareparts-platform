/**
 * Applies fail-closed platform access guards to every inventory-backed admin route.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** the authoritative route inventory plus backend-resolved auth state.
 * - **Invariants:** deep links are evaluated before route content renders, unknown paths remain inside the guarded application boundary, and route errors replace content rather than leaking partial output.
 */

import { Outlet, useLocation } from 'react-router';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@spareparts/ui/components/ui/card';
import { AdminAppShell } from '../components/layout';
import { AdminShellRouteErrorBoundary } from '../components/states/admin-route-error-boundary';
import { ChangePasswordForm } from '../components/states/change-password-form';
import { CompleteProfileForm } from '../components/states/complete-profile-form';
import { MfaSettings } from '../components/states/mfa-settings';
import { RequirePlatformAccess, usePlatformAuth } from '../lib/auth';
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
        <ForcedPasswordChangeGuard>
          <ForcedProfileCompletionGuard>
            <ForcedMfaEnrollmentGuard>
              <Outlet />
            </ForcedMfaEnrollmentGuard>
          </ForcedProfileCompletionGuard>
        </ForcedPasswordChangeGuard>
      </RequirePlatformAccess>
    </AdminAppShell>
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
  const { state } = usePlatformAuth();
  if (state.status === 'authenticated' && state.user.mustChangePassword) {
    return (
      <div className="mx-auto flex min-h-[60vh] w-full max-w-lg items-center px-4 py-10">
        <Card className="w-full">
          <CardHeader>
            <CardTitle>Set a new password</CardTitle>
            <CardDescription>
              Your current password was issued by an administrator and must be replaced before you
              continue.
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
 * Blocks the shell until an invited staff member completes their profile.
 *
 * @param props - Guarded children rendered only when the profile is complete.
 * @param props.children - Nested admin route content.
 * @returns The forced profile setup screen or the guarded children.
 *
 * @remarks
 * The server returns `mustCompleteProfile` in the auth validation response
 * when the staff profile lacks a first or last name. This is a one-time
 * onboarding step placed after the forced password change and before MFA
 * enrollment, so the invitee resolves identity, credential, then factors.
 */
function ForcedProfileCompletionGuard({ children }: { children: React.ReactNode }) {
  const { state, refreshAuth } = usePlatformAuth();
  if (state.status === 'authenticated' && state.user.mustCompleteProfile) {
    return (
      <div className="mx-auto flex min-h-[60vh] w-full max-w-lg items-center px-4 py-10">
        <Card className="w-full">
          <CardHeader>
            <CardTitle>Complete your profile</CardTitle>
            <CardDescription>
              Tell us your name before you continue. Administrators see it in the staff directory
              and it appears in the audit trail.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CompleteProfileForm onCompleted={() => void refreshAuth()} />
          </CardContent>
        </Card>
      </div>
    );
  }
  return <>{children}</>;
}

/**
 * Blocks the shell until an action-capable account enrolls in MFA.
 *
 * @param props - Guarded children rendered only when enrollment is complete or not required.
 * @param props.children - Nested admin route content.
 * @returns The enrollment screen or the guarded children.
 *
 * @remarks
 * The server returns `mustEnrollMfa` in the auth validation response when the
 * account holds any `act:*` permission but has no enabled MFA enrollment.
 * Completing enrollment clears the flag on the next validation.
 */
function ForcedMfaEnrollmentGuard({ children }: { children: React.ReactNode }) {
  const { state, refreshAuth } = usePlatformAuth();
  if (state.status === 'authenticated' && state.user.mustEnrollMfa) {
    return (
      <div className="mx-auto flex min-h-[60vh] w-full max-w-lg items-center px-4 py-10">
        <Card className="w-full">
          <CardHeader>
            <CardTitle>Set up two-factor authentication</CardTitle>
            <CardDescription>
              Your account can perform administrative actions, so multi-factor authentication is
              required before you continue.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <MfaSettings
              mfa={{ enabled: false, confirmedAt: null, recoveryCodesRemaining: 0 }}
              onEnrolled={() => void refreshAuth()}
            />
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
  return <AdminShellRouteErrorBoundary error={error} />;
}
