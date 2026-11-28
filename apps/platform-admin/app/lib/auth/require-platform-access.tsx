import type { ReactNode } from 'react';

import { Button } from '@spareparts/ui/components/ui/button';

import {
  AuthLoadingState,
  ForbiddenState,
  OperationalState,
  UnauthenticatedState,
} from '@/components/states';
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
      <main className="min-h-dvh bg-background text-foreground">
        <UnauthenticatedState />
      </main>
    );
  }

  if (decision.kind === 'forbidden') {
    return (
      <main className="min-h-dvh bg-background text-foreground">
        <ForbiddenState requiredPermission={decision.requiredPermission} />
      </main>
    );
  }

  if (decision.kind === 'unavailable') {
    return (
      <main className="min-h-dvh bg-background text-foreground">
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
              className="min-h-11 w-full px-4 whitespace-normal sm:w-auto"
            >
              Try again
            </Button>
          }
        />
      </main>
    );
  }

  return <>{children}</>;
}
