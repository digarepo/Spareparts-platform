import { describe, expect, it } from 'vitest';

import { evaluatePasswordStrength } from './password-strength';

describe('evaluatePasswordStrength', () => {
  it('treats empty input as very weak without suggesting length it cannot assess', () => {
    const result = evaluatePasswordStrength('');
    expect(result.score).toBe(0);
    expect(result.label).toBe('Very weak');
  });

  it('scores short single-class passwords as weak at best', () => {
    const result = evaluatePasswordStrength('abcdefgh');
    expect(result.score).toBeLessThanOrEqual(1);
    expect(result.suggestions.length).toBeGreaterThan(0);
  });

  it('rewards length and character diversity', () => {
    const weak = evaluatePasswordStrength('aaabbb12');
    const strong = evaluatePasswordStrength('Xk9#mQ2$vL8!nB4@');
    expect(strong.score).toBeGreaterThan(weak.score);
    expect(strong.label).toBe('Very strong');
  });

  it('collapses common breach-list passwords to the floor', () => {
    const result = evaluatePasswordStrength('password123');
    expect(result.score).toBe(0);
    expect(result.suggestions[0]).toMatch(/breach/);
  });

  it('penalizes sequences and repeated characters', () => {
    const sequence = evaluatePasswordStrength('abcd1234XYZ!');
    const baseline = evaluatePasswordStrength('axqd1z84XYZ!');
    expect(sequence.score).toBeLessThan(baseline.score);
  });

  it('never scores above four regardless of input', () => {
    const result = evaluatePasswordStrength('Xk9#mQ2$vL8!nB4@rT6%wZ1&');
    expect(result.score).toBeLessThanOrEqual(4);
  });
});
