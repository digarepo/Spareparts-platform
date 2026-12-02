import { describe, expect, it } from 'vitest';
import { formatStatusLabel, statusVariant } from './status';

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
    ['confirmed', 'success'],
    ['paid', 'success'],
    ['fulfilled', 'success'],
    ['cancelled', 'destructive'],
    ['in_progress', 'warning'],
    ['shipped', 'warning'],
    ['not_recorded', 'neutral'],
    ['not_started', 'neutral'],
  ])('maps %s to %s consistently', (status, variant) => {
    expect(statusVariant(status)).toBe(variant);
  });

  it('formats snake_case statuses as readable labels', () => {
    expect(formatStatusLabel('in_progress')).toBe('In Progress');
    expect(formatStatusLabel('not_recorded')).toBe('Not Recorded');
    expect(formatStatusLabel('')).toBe('Unknown');
  });
});
