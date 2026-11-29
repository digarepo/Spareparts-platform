/**
 * Enforces fail-closed platform access before administrative route content renders.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** backend-resolved platform auth state and exact permission identifiers.
 * - **Invariants:** protected content is never rendered for unauthenticated, unauthorized, or uncertain access states.
 */

import { useEffect, useRef, type ReactNode } from 'react';
import { useLocation } from 'react-router';

import { Button } from '@spareparts/ui/components/ui/button';

import {
  AuthLoadingState,
  ForbiddenState,
  OperationalState,
  PlatformSignInForm,
  UnauthenticatedState,
} from '@/components/states';
import { logAdminTelemetry } from '../telemetry';
import { ADMIN_DEV_PREVIEW_ACCESS_TOKEN, isAdminAuthPreviewEnabled } from './dev-preview-auth';
import { usePlatformAuth } from './platform-auth-context';
import { storeAuthTokens } from './session-storage';
import { evaluateRouteAccess, type AdminAccessRequirement } from './route-access';

interface RequirePlatformAccessProps {
  children: ReactNode;
  requirement?: AdminAccessRequirement;
}

/**
 * Enforces platform authentication, scope, and optional exact permission requirements.
 *
 * @param props - Component props.
 * @param props.children - Protected route content rendered only after access is allowed.
 * @param props.requirement - Optional exact action and resource required for the route.
 * @returns Protected content or a safe loading, unauthenticated, forbidden, or unavailable state.
 *
 * @remarks
 * The component intentionally does not create a `main` landmark because the admin shell owns
 * the single route-level main region.
 */
export function RequirePlatformAccess({ children, requirement }: RequirePlatformAccessProps) {
  const { state, refreshAuth } = usePlatformAuth();
  const location = useLocation();
  const decision = evaluateRouteAccess(state, requirement);

  const accessTelemetryAction =
    decision.kind === 'unauthenticated'
      ? 'route-access-unauthenticated'
      : decision.kind === 'forbidden'
        ? `route-access-forbidden-${decision.reason}`
        : decision.kind === 'unavailable'
          ? 'route-access-unavailable'
          : undefined;
  const accessTelemetryCorrelationId =
    decision.kind === 'unavailable' ? decision.correlationId : undefined;
  const accessTelemetryPermissionId =
    decision.kind === 'forbidden' ? decision.requiredPermission : undefined;
  const lastAccessTelemetryKeyRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!accessTelemetryAction) return;

    const telemetryKey = [
      accessTelemetryAction,
      location.pathname,
      accessTelemetryCorrelationId,
      accessTelemetryPermissionId,
    ].join('|');
    if (lastAccessTelemetryKeyRef.current === telemetryKey) return;
    lastAccessTelemetryKeyRef.current = telemetryKey;

    logAdminTelemetry({
      feature: 'platform-access',
      action: accessTelemetryAction,
      route: location.pathname,
      correlationId: accessTelemetryCorrelationId,
      permissionId: accessTelemetryPermissionId,
    });
  }, [
    accessTelemetryAction,
    accessTelemetryCorrelationId,
    accessTelemetryPermissionId,
    location.pathname,
  ]);

  if (decision.kind === 'loading') return <AuthLoadingState />;

  if (decision.kind === 'unauthenticated') {
    const previewAction = isAdminAuthPreviewEnabled() ? (
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          storeAuthTokens({ accessToken: ADMIN_DEV_PREVIEW_ACCESS_TOKEN });
          void refreshAuth();
        }}
        className="min-h-11 sm:min-h-7 w-full px-4 whitespace-normal"
      >
        Preview UI with mock access
      </Button>
    ) : undefined;

    return (
      <UnauthenticatedState action={<PlatformSignInForm developmentAction={previewAction} />} />
    );
  }

  if (decision.kind === 'forbidden') {
    return <ForbiddenState requiredPermission={decision.requiredPermission} />;
  }

  if (decision.kind === 'unavailable') {
    return (
      <OperationalState
        tone="error"
        title="Access status unavailable"
        description="The platform could not verify access safely. No administrative information is shown while authentication state is uncertain."
        detail={
          decision.correlationId
            ? `Reference: ${decision.correlationId}`
            : `Diagnostic: ${decision.reason}`
        }
        action={
          <Button
            type="button"
            onClick={() => void refreshAuth()}
            className="min-h-11 sm:min-h-7 w-full px-4 whitespace-normal sm:w-auto"
          >
            Try again
          </Button>
        }
      />
    );
  }

  return <>{children}</>;
}
