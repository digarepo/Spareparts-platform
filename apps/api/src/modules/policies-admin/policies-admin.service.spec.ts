import { generateULID } from '@spareparts/contracts';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthService } from '../../auth/auth.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../prisma/auth-context.extension';
import {
  CART_LIFETIME_DAYS,
  CART_MAX_LINE_QUANTITY,
  DEFAULT_RESERVATION_HOLD_MS,
  getReconciliationDefaults,
} from '../../policy/operational-policies';
import { getOperationalPolicyCatalog, PoliciesAdminService } from './policies-admin.service';

const platform = { accountId: 'staff-account', scope: 'platform' } as AuthContext;
function fixture(permissions = ['view:policies']) {
  const getAuthorizationContext = vi.fn().mockResolvedValue({ permissions });
  const store = { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn() };
  return {
    service: new PoliciesAdminService(
      { getAuthorizationContext } as unknown as AuthService,
      { db: { policyDeploymentSnapshot: store } } as unknown as PrismaService,
    ),
    store,
    getAuthorizationContext,
  };
}
afterEach(() => vi.unstubAllEnvs());

describe('PoliciesAdminService', () => {
  it('compares a stored snapshot to live enforced values', async () => {
    const { service, store } = fixture();
    const { policy } = await service.getPolicy(platform, 'cart-lifetime');
    const id = generateULID();
    store.findFirst.mockResolvedValue({
      id,
      policyId: policy.id,
      snapshot: { ...policy, settings: [{ ...policy.settings[0], value: 14 }] },
      deploymentRef: 'release-1',
      actor: 'ci:production',
      reason: 'Approved release',
      correlationId: generateULID(),
      recordedAt: new Date('2026-11-30T10:00:00.000Z'),
    });
    const diff = await service.getDiff(platform, policy.id, { from: id, to: 'current' });
    expect(store.findFirst).toHaveBeenCalledWith({ where: { id, policyId: policy.id } });
    expect(diff.changes).toContainEqual(expect.objectContaining({ before: 14, after: 30 }));
    expect(diff.to).toEqual({ id: 'current', label: 'Current effective values', recordedAt: null });
  });
  it('denies diff and audit reads before accessing evidence', async () => {
    for (const permissions of [[], ['view:audit']]) {
      const { service, store } = fixture(permissions);
      await expect(
        service.getDiff(platform, 'cart-lifetime', { from: generateULID(), to: 'current' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.getAuditEvent(platform, generateULID())).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(store.findFirst).not.toHaveBeenCalled();
    }
    const { service, store } = fixture();
    await expect(service.getAuditEvent(platform, generateULID())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(store.findFirst).not.toHaveBeenCalled();
  });
  it('rejects invalid selections and missing or cross-policy snapshots', async () => {
    const { service, store } = fixture();
    await expect(
      service.getDiff(platform, 'cart-lifetime', { from: 'current', to: 'current' }),
    ).rejects.toThrow('different valid versions');
    expect(store.findFirst).not.toHaveBeenCalled();
    store.findFirst.mockResolvedValue(null);
    await expect(
      service.getDiff(platform, 'cart-lifetime', { from: generateULID(), to: 'current' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
  it('returns validated policy audit evidence only with both grants', async () => {
    const { service, store } = fixture(['view:policies', 'view:audit']);
    const { policy } = await service.getPolicy(platform, 'cart-lifetime');
    const id = generateULID();
    store.findFirst.mockResolvedValue({
      id,
      snapshot: policy,
      deploymentRef: 'release-1',
      actor: 'ci:production',
      reason: 'Approved release',
      correlationId: generateULID(),
      recordedAt: new Date('2026-11-30T10:00:00.000Z'),
      secret: 'not exposed',
    });
    const result = await service.getAuditEvent(platform, id);
    expect(result.event.id).toBe(id);
    expect(result.event).not.toHaveProperty('secret');
    store.findFirst.mockResolvedValue(null);
    await expect(service.getAuditEvent(platform, generateULID())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
  it('bounds history and advances a policy-scoped cursor without losing timestamps', async () => {
    const { service, store } = fixture();
    const { policy } = await service.getPolicy(platform, 'cart-lifetime');
    const rows = Array.from({ length: 21 }, () => ({
      id: generateULID(),
      policyId: policy.id,
      snapshot: policy,
      deploymentRef: 'release-1',
      actor: 'ci:production',
      reason: 'Approved release',
      correlationId: generateULID(),
      recordedAt: new Date('2026-11-30T10:00:00.000Z'),
    }));
    store.findMany.mockResolvedValueOnce(rows);
    const page = await service.getHistory(platform, policy.id);
    expect(page.entries).toHaveLength(20);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toBe(rows[19]!.id);
    expect(page.entries[0]!.recordedAt).toBe('2026-11-30T10:00:00.000Z');
    store.findFirst.mockResolvedValue(rows[19]);
    store.findMany.mockResolvedValueOnce([rows[20]]);
    const last = await service.getHistory(platform, policy.id, page.nextCursor!);
    expect(last.hasMore).toBe(false);
    expect(last.nextCursor).toBeNull();
    expect(store.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: { id: rows[19]!.id }, skip: 1 }),
    );
  });
  it('returns an honest empty history and scopes the database query', async () => {
    const { service, store } = fixture();
    expect(await service.getHistory(platform, 'cart-lifetime')).toEqual({
      entries: [],
      hasMore: false,
      nextCursor: null,
    });
    expect(store.findMany).toHaveBeenCalledWith({
      where: { policyId: 'cart-lifetime' },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      take: 21,
    });
  });
  it('checks permissions and policy identity before reading deployment evidence', async () => {
    const denied = fixture([]);
    await expect(denied.service.getHistory(platform, 'cart-lifetime')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(denied.store.findMany).not.toHaveBeenCalled();
    const allowed = fixture();
    await expect(allowed.service.getHistory(platform, 'missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(allowed.store.findMany).not.toHaveBeenCalled();
  });
  it('rejects cursors from a different policy', async () => {
    const { service, store } = fixture();
    store.findFirst.mockResolvedValue(null);
    await expect(
      service.getHistory(platform, 'cart-lifetime', '01KAY8H4A00000000000000000'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(store.findMany).not.toHaveBeenCalled();
  });
  it('returns deployment-managed policies from the values used by enforcement', async () => {
    const { service, getAuthorizationContext } = fixture();
    const { policies } = await service.listPolicies(platform);
    expect(getAuthorizationContext).toHaveBeenCalledWith(platform.accountId);
    expect(policies).toHaveLength(getOperationalPolicyCatalog().policies.length);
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
