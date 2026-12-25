import { describe, expect, it } from 'vitest';

import { computeOrderEventRetryDelayMs } from '../order-events/retry-policy';

describe('computeOrderEventRetryDelayMs', () => {
  it('uses bounded exponential backoff', () => {
    expect(computeOrderEventRetryDelayMs(1, 'seed')).toBeGreaterThanOrEqual(750);
    expect(computeOrderEventRetryDelayMs(1, 'seed')).toBeLessThanOrEqual(1250);
    expect(computeOrderEventRetryDelayMs(3, 'seed')).toBeGreaterThanOrEqual(3000);
    expect(computeOrderEventRetryDelayMs(3, 'seed')).toBeLessThanOrEqual(5000);
    expect(computeOrderEventRetryDelayMs(20, 'seed')).toBeLessThanOrEqual(75_000);
  });

  it('is deterministic for the same delivery attempt seed and varies by seed', () => {
    expect(computeOrderEventRetryDelayMs(2, 'delivery-a')).toBe(
      computeOrderEventRetryDelayMs(2, 'delivery-a'),
    );
    const values = new Set(
      ['a', 'b', 'c', 'd', 'e', 'f'].map((seed) => computeOrderEventRetryDelayMs(2, seed)),
    );
    expect(values.size).toBeGreaterThan(1);
  });
});
