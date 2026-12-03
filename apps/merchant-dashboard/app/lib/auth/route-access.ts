import { can, type MerchantAction, type MerchantResource } from './permissions';
import type { MerchantAuthState } from './types';

export interface MerchantAccessRequirement {
  action: MerchantAction;
  resource: MerchantResource;
}

export type MerchantRouteAccessDecision =
  | { kind: 'loading' }
  | { kind: 'allowed' }
  | { kind: 'unauthenticated' }
  | {
      kind: 'forbidden';
      reason: 'not-tenant-scope' | 'missing-permission';
      requiredPermission?: string;
    }
  | { kind: 'unavailable'; reason: string; correlationId?: string };

export function evaluateRouteAccess(
  state: MerchantAuthState,
  requirement?: MerchantAccessRequirement,
): MerchantRouteAccessDecision {
  if (state.status === 'loading') return { kind: 'loading' };
  if (state.status === 'unauthenticated') return { kind: 'unauthenticated' };
  if (state.status === 'unavailable') {
    return { kind: 'unavailable', reason: state.reason, correlationId: state.correlationId };
  }

  if (state.user.scope !== 'tenant') {
    return { kind: 'forbidden', reason: 'not-tenant-scope' };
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
