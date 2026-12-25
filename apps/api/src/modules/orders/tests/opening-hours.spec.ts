import { describe, expect, it } from 'vitest';

import {
  computeChannelScheduledAt,
  shiftIntoOpeningHours,
  wallClockInZone,
} from '../order-events/opening-hours';

/**
 * Opening-hours scheduling uses the fixed Africa/Addis_Ababa timezone (UTC+3,
 * no daylight saving). Times below are constructed in UTC and asserted in
 * zoned wall-clock terms.
 */
describe('opening-hours scheduling', () => {
  it('reads weekday and minute-of-day in the pilot zone', () => {
    // 2026-12-25 is a Friday. 09:30 UTC is 12:30 in Addis Ababa.
    const clock = wallClockInZone(new Date('2026-12-25T09:30:00.000Z'));
    expect(clock.weekday).toBe(5);
    expect(clock.minuteOfDay).toBe(12 * 60 + 30);
  });

  it('returns the candidate unchanged when inside opening hours', () => {
    const windows = [{ weekday: 5, closed: false, openMinute: 8 * 60, closeMinute: 18 * 60 }];
    // 10:00 UTC = 13:00 Addis, inside 08:00-18:00.
    const candidate = new Date('2026-12-25T10:00:00.000Z');
    expect(shiftIntoOpeningHours(candidate, windows).toISOString()).toBe(candidate.toISOString());
  });

  it('never gates when no rows are configured', () => {
    const candidate = new Date('2026-12-25T23:00:00.000Z');
    expect(shiftIntoOpeningHours(candidate, []).toISOString()).toBe(candidate.toISOString());
  });

  it('shifts a pre-opening candidate to the same-day opening instant', () => {
    const windows = [{ weekday: 5, closed: false, openMinute: 8 * 60, closeMinute: 18 * 60 }];
    // 01:30 UTC = 04:30 Addis, before the 08:00 opening. Opening is 05:00 UTC.
    const candidate = new Date('2026-12-25T01:30:00.000Z');
    const shifted = shiftIntoOpeningHours(candidate, windows);
    expect(shifted.toISOString()).toBe('2026-12-25T05:00:00.000Z');
  });

  it('shifts a post-close candidate across a closed weekend to Monday opening', () => {
    const windows = [
      { weekday: 5, closed: false, openMinute: 8 * 60, closeMinute: 18 * 60 },
      { weekday: 6, closed: false, openMinute: 8 * 60, closeMinute: 13 * 60 },
      { weekday: 7, closed: true, openMinute: null, closeMinute: null },
      { weekday: 1, closed: false, openMinute: 8 * 60, closeMinute: 18 * 60 },
    ];
    // Friday 16:00 UTC = 19:00 Addis, after Friday close. Saturday window
    // 08:00-13:00 Addis opens at 05:00 UTC Saturday.
    const candidate = new Date('2026-12-25T16:00:00.000Z');
    const shifted = shiftIntoOpeningHours(candidate, windows);
    expect(shifted.toISOString()).toBe('2026-12-26T05:00:00.000Z');
  });

  it('treats missing weekday rows as open rather than skipping the day', () => {
    // Only Friday configured closed-ish hours; Saturday has no row at all,
    // so a post-close Friday candidate lands at Saturday midnight Addis
    // (21:00 UTC Friday).
    const windows = [{ weekday: 5, closed: false, openMinute: 8 * 60, closeMinute: 18 * 60 }];
    const candidate = new Date('2026-12-25T16:30:00.000Z');
    const shifted = shiftIntoOpeningHours(candidate, windows);
    expect(shifted.toISOString()).toBe('2026-12-25T21:00:00.000Z');
  });

  it('applies stage offsets before shifting into opening hours', () => {
    const windows = [{ weekday: 5, closed: false, openMinute: 8 * 60, closeMinute: 18 * 60 }];
    // Order at 01:00 UTC (04:00 Addis, before opening). Reminder +5min still
    // pre-opening, so both initial and reminder converge on the 05:00 UTC opening.
    const occurredAt = new Date('2026-12-25T01:00:00.000Z');
    expect(computeChannelScheduledAt(occurredAt, 0, windows).toISOString()).toBe(
      '2026-12-25T05:00:00.000Z',
    );
    expect(computeChannelScheduledAt(occurredAt, 5 * 60_000, windows).toISOString()).toBe(
      '2026-12-25T05:00:00.000Z',
    );
  });

  it('keeps in-hours stage offsets unshifted', () => {
    const windows = [{ weekday: 5, closed: false, openMinute: 8 * 60, closeMinute: 18 * 60 }];
    // 10:00 UTC = 13:00 Addis, in hours. Escalation +15min stays in hours.
    const occurredAt = new Date('2026-12-25T10:00:00.000Z');
    expect(computeChannelScheduledAt(occurredAt, 15 * 60_000, windows).toISOString()).toBe(
      '2026-12-25T10:15:00.000Z',
    );
  });
});
