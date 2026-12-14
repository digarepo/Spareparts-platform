import { describe, expect, it } from 'vitest';

import { evaluateRouteAccess } from './route-access';
import type { PlatformAuthUser } from './types';

const platformUser: PlatformAuthUser = {
  identityId: 'identity-1',
  accountId: 'account-1',
  scope: 'platform',
  roles: ['platform-observer'],
  permissions: ['view:tenants'],
};

describe('evaluateRouteAccess', () => {
  it('preserves loading, unauthenticated, and unavailable states', () => {
    expect(evaluateRouteAccess({ status: 'loading' }).kind).toBe('loading');
    expect(evaluateRouteAccess({ status: 'unauthenticated' }).kind).toBe('unauthenticated');
    expect(
      evaluateRouteAccess({ status: 'unavailable', reason: 'network', correlationId: 'corr-1' }),
    ).toEqual({ kind: 'unavailable', reason: 'network', correlationId: 'corr-1' });
  });

  it('denies non-platform scopes even when a permission is present', () => {
    const decision = evaluateRouteAccess(
      {
        status: 'authenticated',
        user: { ...platformUser, scope: 'tenant', tenantId: 'tenant-1' },
      },
      { action: 'view', resource: 'tenants' },
    );

    expect(decision).toEqual({ kind: 'forbidden', reason: 'not-platform-scope' });
  });

  it('fails closed when required permission is absent', () => {
    const decision = evaluateRouteAccess(
      { status: 'authenticated', user: { ...platformUser, permissions: [] } },
      { action: 'view', resource: 'tenants' },
    );

    expect(decision).toEqual({
      kind: 'forbidden',
      reason: 'missing-permission',
      requiredPermission: 'view:tenants',
    });
  });

  it('allows platform users with the exact required permission', () => {
    expect(
      evaluateRouteAccess(
        { status: 'authenticated', user: platformUser },
        { action: 'view', resource: 'tenants' },
      ),
    ).toEqual({ kind: 'allowed' });
  });
});
