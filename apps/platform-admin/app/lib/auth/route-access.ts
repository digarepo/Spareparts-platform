import { can, type AdminAction, type AdminResource } from './permissions';
import type { AdminAuthState } from './types';

export interface AdminAccessRequirement {
  action: AdminAction;
  resource: AdminResource;
}

export type AdminRouteAccessDecision =
  | { kind: 'loading' }
  | { kind: 'allowed' }
  | { kind: 'unauthenticated' }
  | {
      kind: 'forbidden';
      reason: 'not-platform-scope' | 'missing-permission';
      requiredPermission?: string;
    }
  | { kind: 'unavailable'; reason: string; correlationId?: string };

export function evaluateRouteAccess(
  state: AdminAuthState,
  requirement?: AdminAccessRequirement,
): AdminRouteAccessDecision {
  if (state.status === 'loading') return { kind: 'loading' };
  if (state.status === 'unauthenticated') return { kind: 'unauthenticated' };
  if (state.status === 'unavailable') {
    return { kind: 'unavailable', reason: state.reason, correlationId: state.correlationId };
  }

  if (state.user.scope !== 'platform') {
    return { kind: 'forbidden', reason: 'not-platform-scope' };
  }

  if (!requirement) return { kind: 'allowed' };

  if (!can(state.user.permissions, requirement.action, requirement.resource)) {
    return {
      kind: 'forbidden',
      reason: 'missing-permission',
      requiredPermission: `${requirement.action}:${requirement.resource}`,
    };
  }

  return { kind: 'allowed' };
}
