'use client';

import { useEffect, useState } from 'react';
import {
  formatDateTime,
  formatRelativeDateTime,
  getDisplayTimeZone,
  DEFAULT_TIME_ZONE,
} from '../../lib/format';

export function ActivityTimestamp({ value }: { value: string | null | undefined }) {
  const [clock, setClock] = useState<{ now: number; timeZone: string }>();
  useEffect(() => {
    const update = () => setClock({ now: Date.now(), timeZone: getDisplayTimeZone() });
    update();
    const interval = setInterval(update, 60_000);
    return () => clearInterval(interval);
  }, [value]);
  const date = value ? new Date(value) : undefined;
  if (!date || Number.isNaN(date.getTime()))
    return <span className="text-muted-foreground">Not recorded</span>;
  const absolute = formatDateTime(date, clock?.timeZone ?? DEFAULT_TIME_ZONE);
  const label = clock ? formatRelativeDateTime(date, clock.now, clock.timeZone) : absolute;
  return (
    <time
      dateTime={date.toISOString()}
      title={absolute}
      aria-label={label === absolute ? absolute : `${label}, ${absolute}`}
    >
      {label}
    </time>
  );
}
