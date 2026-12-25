/**
 * Opening-hours-aware scheduling for interruption channels in the fixed
 * pilot timezone Africa/Addis_Ababa.
 *
 * @remarks
 * Africa/Addis_Ababa has no daylight saving transitions, but the conversion
 * below derives the offset through the platform timezone database rather
 * than hardcoding +03:00 so behavior stays correct under any future timezone
 * data revision. Gating applies to interruption channels only; the durable
 * inbox is silent history and is never delayed.
 */

export const PILOT_NOTIFICATION_TIMEZONE = 'Africa/Addis_Ababa';

export interface OperatingHoursWindow {
  weekday: number;
  closed: boolean;
  openMinute: number | null;
  closeMinute: number | null;
}

interface WallClock {
  weekday: number;
  minuteOfDay: number;
  epochMs: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function zoneFormatter(timezone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timezone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  formatterCache.set(timezone, formatter);
  return formatter;
}

const WEEKDAY_INDEX: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

/** Reads the wall-clock weekday and minute-of-day for an instant in the pilot zone. */
export function wallClockInZone(instant: Date, timezone = PILOT_NOTIFICATION_TIMEZONE): WallClock {
  const parts = zoneFormatter(timezone).formatToParts(instant);
  const values = new Map(parts.map((part) => [part.type, part.value]));
  const weekday = WEEKDAY_INDEX[values.get('weekday') ?? ''] ?? 1;
  const hour = Number(values.get('hour') ?? '0');
  const minute = Number(values.get('minute') ?? '0');
  return { weekday, minuteOfDay: hour * 60 + minute, epochMs: instant.getTime() };
}

/**
 * Converts a zoned wall-clock reading back into a UTC instant.
 *
 * @remarks Iterative refinement of the timezone offset; converges in two
 * passes for zones without a daylight-saving transition near the target.
 */
function instantForZonedWallClock(
  input: { year: number; month: number; day: number; minuteOfDay: number },
  timezone: string,
): Date {
  let guess = Date.UTC(input.year, input.month - 1, input.day, 0, input.minuteOfDay);
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const parts = zoneFormatter(timezone).formatToParts(new Date(guess));
    const values = new Map(parts.map((part) => [part.type, part.value]));
    const zonedAsUtc = Date.UTC(
      Number(values.get('year')),
      Number(values.get('month')) - 1,
      Number(values.get('day')),
      Number(values.get('hour')),
      Number(values.get('minute')),
    );
    const targetAsUtc = Date.UTC(input.year, input.month - 1, input.day, 0, input.minuteOfDay);
    const error = zonedAsUtc - targetAsUtc;
    if (error === 0) break;
    guess -= error;
  }
  return new Date(guess);
}

function calendarParts(
  instant: Date,
  timezone: string,
): { year: number; month: number; day: number } {
  const parts = zoneFormatter(timezone).formatToParts(instant);
  const values = new Map(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(values.get('year')),
    month: Number(values.get('month')),
    day: Number(values.get('day')),
  };
}

function windowFor(
  windows: OperatingHoursWindow[],
  weekday: number,
): OperatingHoursWindow | undefined {
  return windows.find((entry) => entry.weekday === weekday);
}

function isOpenAt(windows: OperatingHoursWindow[], clock: WallClock): boolean {
  const window = windowFor(windows, clock.weekday);
  // Missing rows mean no gating: alerts fail open, never silently delayed.
  if (!window || (window.closed === false && window.openMinute === null)) return true;
  if (window.closed) return false;
  if (window.openMinute === null || window.closeMinute === null) return true;
  return clock.minuteOfDay >= window.openMinute && clock.minuteOfDay < window.closeMinute;
}

/**
 * Computes the opening instant for the given weekday window on the calendar
 * day of `reference` in the pilot zone.
 */
function openingInstant(
  reference: Date,
  weekday: number,
  openMinute: number,
  timezone: string,
): Date {
  const calendar = calendarParts(reference, timezone);
  return instantForZonedWallClock(
    { year: calendar.year, month: calendar.month, day: calendar.day, minuteOfDay: openMinute },
    timezone,
  );
}

/**
 * Shifts a candidate send time into the tenant's next open window.
 *
 * @remarks When the candidate already falls inside opening hours it returns
 * unchanged. Otherwise the result is the next opening instant within an
 * eight-day horizon. Missing weekday rows never gate. A tenant with no rows
 * at all is always open, so callers can pass an empty array to disable
 * gating entirely.
 */
export function shiftIntoOpeningHours(
  candidate: Date,
  windows: OperatingHoursWindow[],
  timezone = PILOT_NOTIFICATION_TIMEZONE,
): Date {
  if (windows.length === 0) return candidate;
  if (isOpenAt(windows, wallClockInZone(candidate, timezone))) return candidate;

  // Scan forward day by day in the zoned calendar. Africa/Addis_Ababa has
  // no daylight-saving transitions, so 24-hour stepping lands on successive
  // zoned calendar days exactly. Bounded at eight days so pathological
  // all-closed configurations cannot loop; the fallback is the unshifted
  // candidate (alert delivered rather than silently dropped).
  for (let dayOffset = 0; dayOffset <= 8; dayOffset += 1) {
    const probe = new Date(candidate.getTime() + dayOffset * 24 * 60 * 60 * 1000);
    const clock = wallClockInZone(probe, timezone);
    const window = windowFor(windows, clock.weekday);
    if (window?.closed) continue;
    // A missing row or a minute-less open row means the day is open from
    // midnight; otherwise the day opens at its configured minute.
    const openMinute = window?.openMinute ?? 0;
    const opening = openingInstant(probe, clock.weekday, openMinute, timezone);
    if (opening.getTime() >= candidate.getTime()) {
      return opening;
    }
  }
  return candidate;
}

/**
 * Computes the opening-hours-aware send time for one stage.
 *
 * @remarks The stage instant is `occurredAt + offsetMs`, shifted forward to
 * the next opening when it falls outside the tenant's windows. Stages may
 * converge on the same opening instant; ordering is preserved because
 * offsets are monotonic.
 */
export function computeChannelScheduledAt(
  occurredAt: Date,
  offsetMs: number,
  windows: OperatingHoursWindow[],
  timezone = PILOT_NOTIFICATION_TIMEZONE,
): Date {
  const candidate = new Date(occurredAt.getTime() + offsetMs);
  return shiftIntoOpeningHours(candidate, windows, timezone);
}
