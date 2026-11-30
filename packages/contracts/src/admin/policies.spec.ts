import { describe, expect, it } from 'vitest';
import { AdminPoliciesListResponseSchema, AdminPolicyDetailResponseSchema } from './policies';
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
