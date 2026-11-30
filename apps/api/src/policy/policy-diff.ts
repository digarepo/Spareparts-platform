import { AdminPlatformPolicySchema, type AdminPolicyDiffChange } from '@spareparts/contracts/admin';

export function diffPolicySnapshots(
  beforeInput: unknown,
  afterInput: unknown,
): AdminPolicyDiffChange[] {
  const before = AdminPlatformPolicySchema.parse(beforeInput);
  const after = AdminPlatformPolicySchema.parse(afterInput);
  if (before.id !== after.id) throw new Error('Cannot compare different policies');
  const changes: AdminPolicyDiffChange[] = [];
  const add = (
    path: string,
    label: string,
    previous: string | number | boolean | undefined,
    next: string | number | boolean | undefined,
  ) => {
    if (previous === next) return;
    changes.push({
      path,
      label,
      change: previous === undefined ? 'added' : next === undefined ? 'removed' : 'changed',
      before: previous ?? null,
      after: next ?? null,
    });
  };
  for (const [key, label] of [
    ['name', 'Name'],
    ['description', 'Description'],
    ['scope', 'Applies to'],
    ['editable', 'Editing available'],
    ['changeManagement', 'Change management'],
  ] as const) {
    add(`/${key}`, label, before[key], after[key]);
  }
  const previousSettings = new Map(before.settings.map((setting) => [setting.key, setting]));
  const nextSettings = new Map(after.settings.map((setting) => [setting.key, setting]));
  const keys = [...new Set([...previousSettings.keys(), ...nextSettings.keys()])].sort();
  for (const key of keys) {
    const previous = previousSettings.get(key);
    const next = nextSettings.get(key);
    const escaped = key.replace(/~/g, '~0').replace(/\//g, '~1');
    for (const [field, suffix] of [
      ['label', 'label'],
      ['value', 'value'],
      ['unit', 'unit'],
    ] as const) {
      add(
        `/settings/${escaped}/${field}`,
        `${next?.label ?? previous!.label}: ${suffix}`,
        previous?.[field],
        next?.[field],
      );
    }
  }
  return changes.sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
  );
}
