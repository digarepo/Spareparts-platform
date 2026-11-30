import { describe, expect, it } from 'vitest';
import { formatRelativeDateTime } from '@spareparts/ui/lib/format';

const now = Date.parse('2026-11-30T12:00:00Z');
const zone = 'Africa/Addis_Ababa';

describe('relative activity timestamps', () => {
  it.each([
    [0, 'Just now'],
    [59, 'Just now'],
    [60, 'A minute ago'],
    [119, 'A minute ago'],
    [120, '2 minutes ago'],
    [3599, '59 minutes ago'],
    [3600, 'An hour ago'],
    [7200, '2 hours ago'],
  ])('formats %s seconds ago', (seconds, label) => {
    expect(formatRelativeDateTime(now - Number(seconds) * 1000, now, zone)).toBe(label);
  });
  it('uses local calendar days, not UTC days or fixed 24-hour windows', () => {
    expect(formatRelativeDateTime('2026-11-29T21:01:00Z', now, zone)).toBe('14 hours ago');
    expect(formatRelativeDateTime('2026-11-29T20:59:00Z', now, zone)).toBe('Yesterday');
    expect(formatRelativeDateTime('2026-11-28T12:00:00Z', now, zone)).toBe(
      '28 Nov 2026, 15:00:00 EAT',
    );
    expect(
      formatRelativeDateTime(
        '2026-03-08T04:30:00Z',
        Date.parse('2026-03-08T08:00:00Z'),
        'America/New_York',
      ),
    ).toBe('Yesterday');
  });
  it('does not imply recent presence for future, missing, or invalid timestamps', () => {
    expect(formatRelativeDateTime(now + 60_000, now, zone)).toBe('30 Nov 2026, 15:01:00 EAT');
    expect(formatRelativeDateTime(null, now, zone)).toBeUndefined();
    expect(formatRelativeDateTime('invalid', now, zone)).toBeUndefined();
  });
});
