import { describe, expect, it } from 'vitest';

import { formatVehicleLabel } from './fitment';

describe('formatVehicleLabel', () => {
  const base = {
    make: 'Toyota',
    model: 'Corolla',
    generation: 'E140',
    yearStart: 2006,
    yearEnd: 2013,
    marketVariant: '',
  };

  it('renders make, model, generation, and the bounded year span', () => {
    expect(formatVehicleLabel(base)).toBe('Toyota Corolla E140, 2006 to 2013');
  });

  it('renders an open-ended span as to present rather than the sentinel year', () => {
    expect(formatVehicleLabel({ ...base, yearEnd: 2100 })).toBe(
      'Toyota Corolla E140, 2006 to present',
    );
  });

  it('omits generation when unspecified and includes the market variant when present', () => {
    expect(formatVehicleLabel({ ...base, generation: '', marketVariant: 'Gulf' })).toBe(
      'Toyota Corolla, 2006 to 2013 (Gulf)',
    );
  });
});
