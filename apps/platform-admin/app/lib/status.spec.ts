import { describe, expect, it } from 'vitest';
import { statusVariant } from './status';

describe('semantic status badges', () => {
  it.each([
    ['active', 'success'],
    ['success', 'success'],
    ['suspended', 'destructive'],
    ['failed', 'destructive'],
    ['invited', 'warning'],
    ['pending', 'warning'],
    ['inactive', 'neutral'],
    ['closed', 'neutral'],
    ['unknown', 'neutral'],
    [' Active ', 'success'],
  ])('maps %s to %s consistently', (status, variant) => {
    expect(statusVariant(status)).toBe(variant);
  });
});
