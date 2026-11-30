import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../auth/auth.service';
import type { AuthContext } from '../../prisma/auth-context.extension';
import {
  CART_LIFETIME_DAYS,
  CART_MAX_LINE_QUANTITY,
  DEFAULT_RESERVATION_HOLD_MS,
  getReconciliationDefaults,
} from '../../policy/operational-policies';
import { PoliciesAdminService } from './policies-admin.service';

const platform = { accountId: 'staff-account', scope: 'platform' } as AuthContext;
function fixture(permissions = ['view:policies']) {
  const getAuthorizationContext = vi.fn().mockResolvedValue({ permissions });
  return {
    service: new PoliciesAdminService({ getAuthorizationContext } as unknown as AuthService),
    getAuthorizationContext,
  };
}
afterEach(() => vi.unstubAllEnvs());

describe('PoliciesAdminService', () => {
  it('returns deployment-managed policies from the values used by enforcement', async () => {
    const { service, getAuthorizationContext } = fixture();
    const { policies } = await service.listPolicies(platform);
    expect(getAuthorizationContext).toHaveBeenCalledWith(platform.accountId);
    expect(policies).toHaveLength(4);
    expect(policies.every((p) => !p.editable && p.changeManagement === 'deployment')).toBe(true);
    expect(policies.find((p) => p.id === 'cart-lifetime')?.settings[0]?.value).toBe(
      CART_LIFETIME_DAYS,
    );
    expect(policies.find((p) => p.id === 'cart-quantity')?.settings[0]?.value).toBe(
      CART_MAX_LINE_QUANTITY,
    );
    expect(policies.find((p) => p.id === 'reservation-hold')?.settings[0]?.value).toBe(
      DEFAULT_RESERVATION_HOLD_MS / 60_000,
    );
  });
  it('uses the same bounded environment defaults as payment reconciliation', async () => {
    vi.stubEnv('PAYMENT_RECONCILIATION_MIN_AGE_MINUTES', '12');
    vi.stubEnv('PAYMENT_RECONCILIATION_BATCH_LIMIT', '1000');
    const defaults = getReconciliationDefaults();
    expect(defaults).toEqual({ olderThanMinutes: 12, limit: 100 });
    const { policy } = await fixture().service.getPolicy(platform, 'payment-reconciliation');
    expect(policy.settings.map((s) => s.value)).toEqual([
      defaults.olderThanMinutes,
      defaults.limit,
      100,
    ]);
    expect(policy.scope).toContain('Each phase');
  });
  it('preserves existing fallback and zero-value configuration semantics', () => {
    vi.stubEnv('PAYMENT_RECONCILIATION_MIN_AGE_MINUTES', 'invalid');
    vi.stubEnv('PAYMENT_RECONCILIATION_BATCH_LIMIT', '-1');
    expect(getReconciliationDefaults()).toEqual({ olderThanMinutes: 5, limit: 25 });
    vi.stubEnv('PAYMENT_RECONCILIATION_MIN_AGE_MINUTES', '');
    vi.stubEnv('PAYMENT_RECONCILIATION_BATCH_LIMIT', '0');
    expect(getReconciliationDefaults()).toEqual({ olderThanMinutes: 0, limit: 1 });
  });
  it('rejects missing or wrong permissions on list and detail before record lookup', async () => {
    const { service } = fixture(['act:policies']);
    await expect(service.listPolicies(platform)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.getPolicy(platform, 'unknown')).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('rejects non-platform callers even if a view grant exists', async () => {
    const { service, getAuthorizationContext } = fixture();
    const tenant = { ...platform, scope: 'tenant' } as AuthContext;
    await expect(service.listPolicies(tenant)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.getPolicy(tenant, 'cart-lifetime')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(getAuthorizationContext).not.toHaveBeenCalled();
  });
  it('fails closed when durable authorization is unavailable', async () => {
    const { service, getAuthorizationContext } = fixture();
    getAuthorizationContext.mockRejectedValueOnce(new Error('unavailable'));
    await expect(service.listPolicies(platform)).rejects.toThrow('unavailable');
  });
  it('returns a selected policy and rejects unknown identifiers', async () => {
    const { service } = fixture();
    expect((await service.getPolicy(platform, 'cart-lifetime')).policy.id).toBe('cart-lifetime');
    await expect(service.getPolicy(platform, 'unknown')).rejects.toBeInstanceOf(NotFoundException);
  });
});
