import { describe, expect, it } from 'vitest';
import { diffPolicySnapshots } from './policy-diff';
const policy = {
  id: 'cart-lifetime',
  name: 'Cart lifetime',
  description: 'Carts expire.',
  scope: 'New carts.',
  editable: false,
  changeManagement: 'deployment',
  settings: [{ key: 'lifetime', label: 'Lifetime', value: 30, unit: 'days' }],
};
describe('policy snapshot diff', () => {
  it('reports scalar changes with explicit before and after values', () => {
    const changes = diffPolicySnapshots(policy, {
      ...policy,
      settings: [{ ...policy.settings[0], value: 14 }],
    });
    expect(changes).toEqual([
      {
        path: '/settings/lifetime/value',
        label: 'Lifetime: value',
        change: 'changed',
        before: 30,
        after: 14,
      },
    ]);
  });
  it('is independent of object and settings order', () => {
    const first = {
      ...policy,
      settings: [...policy.settings, { key: 'other', label: 'Other', value: 1, unit: 'items' }],
    };
    expect(
      diffPolicySnapshots(first, {
        ...Object.fromEntries(Object.entries(first).reverse()),
        settings: [...first.settings].reverse(),
      }),
    ).toEqual([]);
  });
  it('sorts additions and removals deterministically and escapes JSON pointers', () => {
    const changes = diffPolicySnapshots(policy, {
      ...policy,
      description: 'Updated.',
      settings: [{ key: 'a/b~c', label: 'New setting', value: 0, unit: 'items' }],
    });
    expect(changes.map((row) => row.path)).toEqual([...changes.map((row) => row.path)].sort());
    expect(changes).toContainEqual(
      expect.objectContaining({
        path: '/settings/a~1b~0c/value',
        change: 'added',
        before: null,
        after: 0,
      }),
    );
    expect(changes).toContainEqual(
      expect.objectContaining({
        path: '/settings/lifetime/value',
        change: 'removed',
        before: 30,
        after: null,
      }),
    );
  });
  it('ignores undeclared fields rather than exposing arbitrary stored JSON', () => {
    expect(diffPolicySnapshots({ ...policy, secret: 'old' }, { ...policy, secret: 'new' })).toEqual(
      [],
    );
  });
  it('rejects duplicate keys and cross-policy comparisons', () => {
    expect(() =>
      diffPolicySnapshots(policy, {
        ...policy,
        settings: [policy.settings[0], policy.settings[0]],
      }),
    ).toThrow();
    expect(() => diffPolicySnapshots(policy, { ...policy, id: 'other-policy' })).toThrow(
      'different policies',
    );
  });
});
