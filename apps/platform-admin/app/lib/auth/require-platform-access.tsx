import type { ReactNode } from 'react';

import { AuthAccessState, AuthLoadingState } from '@/components/states/auth-access-state';
import { usePlatformAuth } from './platform-auth-context';
import { evaluateRouteAccess, type AdminAccessRequirement } from './route-access';

interface RequirePlatformAccessProps {
  children: ReactNode;
  requirement?: AdminAccessRequirement;
}

export function RequirePlatformAccess({ children, requirement }: RequirePlatformAccessProps) {
  const { state, refreshAuth } = usePlatformAuth();
  const decision = evaluateRouteAccess(state, requirement);

  if (decision.kind === 'loading') return <AuthLoadingState />;

  if (decision.kind === 'unauthenticated') {
    return (
      <AuthAccessState
        title="Platform sign-in required"
        description="This area is restricted to platform staff. Authentication is required before any administrative information can be shown."
      />
    );
  }

  if (decision.kind === 'forbidden') {
    return (
      <AuthAccessState
        tone="warning"
        title="Access not permitted"
        description="Your authenticated identity does not have the platform permission required to view this area."
        detail={
          decision.requiredPermission
            ? `Required permission: ${decision.requiredPermission}`
            : undefined
        }
      />
    );
  }

  if (decision.kind === 'unavailable') {
    return (
      <AuthAccessState
        tone="error"
        title="Access status unavailable"
        description="The platform could not verify access safely. No administrative information is shown while authentication state is uncertain."
        detail={decision.correlationId ? `Reference: ${decision.correlationId}` : decision.reason}
        action={
          <button
            type="button"
            onClick={() => void refreshAuth()}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:w-auto"
          >
            Try again
          </button>
        }
      />
    );
  }

  return <>{children}</>;
}
