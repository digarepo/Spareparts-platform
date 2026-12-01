import { describe, expect, it } from 'vitest';

import {
  formatAuditOutcomeLabel,
  formatAuditTimestamp,
  getAuditOutcomeTone,
  toAuditIsoTimestamp,
} from './audit-format';

describe('audit formatting conventions', () => {
  it('formats timestamps in EAT while keeping machine-readable timestamps in UTC', () => {
    expect(formatAuditTimestamp('2026-11-28T12:34:56.000Z', 'Africa/Addis_Ababa')).toBe(
      '28 Nov 2026, 15:34:56 EAT',
    );
    expect(toAuditIsoTimestamp('2026-11-28T12:34:56.000Z')).toBe('2026-11-28T12:34:56.000Z');
  });

  it('does not fabricate timestamps for missing or invalid values', () => {
    expect(formatAuditTimestamp(undefined)).toBeUndefined();
    expect(formatAuditTimestamp('not-a-date')).toBeUndefined();
    expect(toAuditIsoTimestamp(null)).toBeUndefined();
  });

  it('normalizes common outcome labels without hiding unfamiliar outcome values', () => {
    expect(formatAuditOutcomeLabel('success')).toBe('Succeeded');
    expect(formatAuditOutcomeLabel('partial_success')).toBe('Partially completed');
    expect(formatAuditOutcomeLabel('denied')).toBe('Blocked');
    expect(formatAuditOutcomeLabel('retry_scheduled')).toBe('Retry scheduled');
    expect(formatAuditOutcomeLabel(undefined)).toBe('Not recorded');
  });

  it('assigns semantic tones while preserving text meaning', () => {
    expect(getAuditOutcomeTone('completed')).toBe('success');
    expect(getAuditOutcomeTone('failed')).toBe('error');
    expect(getAuditOutcomeTone('blocked')).toBe('error');
    expect(getAuditOutcomeTone('partial')).toBe('warning');
    expect(getAuditOutcomeTone('unfamiliar')).toBe('neutral');
  });
});
