export const DEFAULT_TIME_ZONE = 'Africa/Addis_Ababa';
type DateValue = string | number | Date | null | undefined;

export function getDisplayTimeZone(): string {
  if (typeof window === 'undefined') return DEFAULT_TIME_ZONE;
  return Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TIME_ZONE;
}

function asDate(value: DateValue): Date | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export function formatDate(value: DateValue, timeZone = getDisplayTimeZone()): string | undefined {
  const dateOnly = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = asDate(value);
  if (!date || (dateOnly && date.toISOString().slice(0, 10) !== value)) return undefined;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: dateOnly ? 'UTC' : timeZone,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatDateTime(
  value: DateValue,
  timeZone = getDisplayTimeZone(),
): string | undefined {
  const date = asDate(value);
  if (!date) return undefined;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZoneName: 'short',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value;
  const zone = [
    'Africa/Addis_Ababa',
    'Africa/Nairobi',
    'Africa/Kampala',
    'Africa/Dar_es_Salaam',
  ].includes(timeZone)
    ? 'EAT'
    : part('timeZoneName');
  return `${part('day')} ${part('month')} ${part('year')}, ${part('hour')}:${part('minute')}:${part('second')} ${zone}`;
}

export function formatRelativeDateTime(
  value: DateValue,
  now = Date.now(),
  timeZone = getDisplayTimeZone(),
): string | undefined {
  const date = asDate(value);
  if (!date || !Number.isFinite(now)) return undefined;
  const elapsed = now - date.getTime();
  if (elapsed < 0) return formatDateTime(date, timeZone);
  const localDay = (instant: Date) => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(instant);
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((entry) => entry.type === type)?.value);
    return Date.UTC(part('year'), part('month') - 1, part('day')) / 86_400_000;
  };
  const days = localDay(new Date(now)) - localDay(date);
  if (days === 1) return 'Yesterday';
  if (days !== 0) return formatDateTime(date, timeZone);
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes === 0) return 'Just now';
  if (minutes === 1) return 'A minute ago';
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  return hours === 1 ? 'An hour ago' : `${hours} hours ago`;
}

export function formatMoney(
  value: string | number | null | undefined,
  currency = 'ETB',
): string | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const decimal = typeof value === 'number' ? String(value) : value;
  if (!/^-?\d+(\.\d{1,2})?$/.test(decimal) || !/^[A-Z]{3}$/.test(currency)) return undefined;
  const negative = decimal.startsWith('-');
  const [whole = '0', fraction = ''] = decimal.replace(/^-/, '').split('.');
  const grouped = BigInt(whole).toLocaleString('en-US');
  return `${currency} ${negative ? '-' : ''}${grouped}.${fraction.padEnd(2, '0')}`;
}
