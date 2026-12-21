import { describe, expect, it } from 'vitest';
import {
  AdminPoliciesListResponseSchema,
  AdminPolicyDetailResponseSchema,
  AdminPolicyDeploymentInputSchema,
  AdminPolicyHistoryResponseSchema,
  AdminPolicyDiffQuerySchema,
  AdminPolicyDiffResponseSchema,
  AdminPolicyAuditResponseSchema,
} from './policies';
const policy = {
  id: 'cart-lifetime',
  name: 'Cart lifetime',
  description: 'New carts expire.',
  scope: 'New carts across the platform.',
  editable: false,
  changeManagement: 'deployment',
  settings: [{ key: 'lifetimeDays', label: 'Cart lifetime', value: 30, unit: 'days' }],
};
describe('admin policy contracts', () => {
  const entry = {
    id: '01KAY8H4A00000000000000000',
    correlationId: '01KAY8H4A00000000000000001',
    deploymentRef: 'release-1',
    actor: 'ci:production',
    reason: 'Approved release',
    recordedAt: '2026-11-30T10:00:00.000Z',
    snapshot: policy,
  };
  it('validates explicit comparisons and rejects identical or malformed selectors', () => {
    expect(AdminPolicyDiffQuerySchema.safeParse({ from: entry.id, to: 'current' }).success).toBe(
      true,
    );
    expect(AdminPolicyDiffQuerySchema.safeParse({ from: 'current', to: 'current' }).success).toBe(
      false,
    );
    expect(AdminPolicyDiffQuerySchema.safeParse({ from: '../secret', to: 'current' }).success).toBe(
      false,
    );
  });
  it('bounds diff responses and validates audit evidence without arbitrary JSON fields', () => {
    const event = AdminPolicyAuditResponseSchema.parse({
      event: { ...entry, secret: 'private' },
    }).event;
    expect(event).not.toHaveProperty('secret');
    const response = {
      policyId: policy.id,
      from: { id: entry.id, label: 'release-1', recordedAt: entry.recordedAt },
      to: { id: 'current', label: 'Current effective values', recordedAt: null },
      changes: [],
    };
    expect(AdminPolicyDiffResponseSchema.safeParse(response).success).toBe(true);
    expect(
      AdminPolicyDiffResponseSchema.safeParse({
        ...response,
        changes: [
          {
            path: '/settings/value',
            label: 'Value',
            change: 'changed',
            before: { secret: 'private' },
            after: 30,
          },
        ],
      }).success,
    ).toBe(false);
  });
  it('rejects duplicate setting keys', () => {
    expect(
      AdminPolicyDetailResponseSchema.safeParse({
        policy: { ...policy, settings: [policy.settings[0], policy.settings[0]] },
      }).success,
    ).toBe(false);
  });
  it('validates deployment evidence and an explicitly empty history', () => {
    expect(
      AdminPolicyHistoryResponseSchema.parse({ entries: [entry], hasMore: false, nextCursor: null })
        .entries[0],
    ).toEqual(entry);
    expect(
      AdminPolicyHistoryResponseSchema.safeParse({ entries: [], hasMore: false, nextCursor: null })
        .success,
    ).toBe(true);
  });
  it('requires actor, reason and deployment reference', () => {
    for (const key of ['actor', 'reason', 'deploymentRef']) {
      expect(AdminPolicyDeploymentInputSchema.safeParse({ ...entry, [key]: ' ' }).success).toBe(
        false,
      );
    }
  });
  it('rejects invalid timestamps, audit ids and unbounded history pages', () => {
    for (const invalid of [
      { ...entry, id: 'invented' },
      { ...entry, recordedAt: 'yesterday' },
    ]) {
      expect(
        AdminPolicyHistoryResponseSchema.safeParse({
          entries: [invalid],
          hasMore: false,
          nextCursor: null,
        }).success,
      ).toBe(false);
    }
    expect(
      AdminPolicyHistoryResponseSchema.safeParse({
        entries: Array(21).fill(entry),
        hasMore: true,
        nextCursor: entry.id,
      }).success,
    ).toBe(false);
  });
  it('accepts explicit string and boolean operational values', () => {
    const financialPolicy = {
      ...policy,
      settings: [
        { key: 'priceTaxTreatment', label: 'Tax treatment', value: 'inclusive', unit: 'mode' },
        { key: 'flatAmount', label: 'Flat delivery amount', value: '50.00', unit: 'ETB' },
      ],
    };
    expect(AdminPolicyDetailResponseSchema.safeParse({ policy: financialPolicy }).success).toBe(
      true,
    );
  });
  it('validates list and detail envelopes', () => {
    expect(AdminPoliciesListResponseSchema.parse({ policies: [policy] }).policies).toEqual([
      policy,
    ]);
    expect(AdminPolicyDetailResponseSchema.parse({ policy }).policy).toEqual(policy);
  });
  it('does not imply unsupported editing', () => {
    expect(
      AdminPolicyDetailResponseSchema.safeParse({ policy: { ...policy, editable: true } }).success,
    ).toBe(false);
  });
  it.each([-1, NaN, Infinity])('rejects invalid effective values: %s', (value) => {
    expect(
      AdminPolicyDetailResponseSchema.safeParse({
        policy: { ...policy, settings: [{ ...policy.settings[0], value }] },
      }).success,
    ).toBe(false);
  });
});
