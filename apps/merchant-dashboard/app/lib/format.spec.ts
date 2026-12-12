import { describe, expect, it, vi } from 'vitest';
import {
  formatDate,
  formatDateTime,
  formatMoney,
  formatPhone,
  DEFAULT_TIME_ZONE,
  getDisplayTimeZone,
} from './format';

describe('display formatting', () => {
  it('detects the browser timezone rather than using the server timezone', () => {
    expect(getDisplayTimeZone()).toBe(DEFAULT_TIME_ZONE);
    vi.stubGlobal('window', {});
    const resolved = Intl.DateTimeFormat().resolvedOptions();
    const spy = vi
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ ...resolved, timeZone: 'Europe/London' });
    try {
      expect(getDisplayTimeZone()).toBe('Europe/London');
      spy.mockReturnValue({ ...resolved, timeZone: '' });
      expect(getDisplayTimeZone()).toBe(DEFAULT_TIME_ZONE);
    } finally {
      spy.mockRestore();
      vi.unstubAllGlobals();
    }
  });
  it('uses EAT by default on the server, detects explicit timezones, and preserves date-only calendar days', () => {
    expect(formatDateTime('2026-11-28T23:34:56Z', DEFAULT_TIME_ZONE)).toBe(
      '29 Nov 2026, 02:34:56 EAT',
    );
    expect(formatDateTime('2026-11-28T23:34:56Z', 'America/New_York')).toBe(
      '28 Nov 2026, 18:34:56 GMT-5',
    );
    expect(formatDateTime('2026-07-28T23:34:56Z', 'America/New_York')).toBe(
      '28 Jul 2026, 19:34:56 GMT-4',
    );
    expect(formatDate('2026-11-28', 'America/Los_Angeles')).toBe('28 Nov 2026');
    expect(formatDate('2026-02-30')).toBeUndefined();
    expect(formatDateTime('bad')).toBeUndefined();
    expect(formatDateTime(null)).toBeUndefined();
  });

  it('formats decimal strings without rounding through binary floats or dropping precision', () => {
    expect(formatMoney('1234567')).toBe('ETB 1,234,567.00');
    expect(formatMoney('1234567.5')).toBe('ETB 1,234,567.50');
    expect(formatMoney('9999999999999999.99')).toBe('ETB 9,999,999,999,999,999.99');
    expect(formatMoney(0)).toBe('ETB 0.00');
    expect(formatMoney('-10.25', 'USD')).toBe('USD -10.25');
    expect(formatMoney('')).toBeUndefined();
    expect(formatMoney('abc')).toBeUndefined();
    expect(formatMoney('1.234')).toBeUndefined();
  });

  it('shows the same phone format for local and canonical input', () => {
    for (const phone of ['911223344', '0911223344', '+251911223344']) {
      expect(formatPhone(phone)).toBe('+251 91 122 3344');
    }
    expect(formatPhone('invalid')).toBeUndefined();
  });
});
