/** Tenant operating hours: opening windows that gate push and SMS interruptions. */

import { useEffect, useState } from 'react';
import type { Route } from './+types/operating-hours';
import { toast } from 'sonner';

import { Checkbox } from '@spareparts/ui/components/ui/checkbox';
import { Input } from '@spareparts/ui/components/ui/input';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@spareparts/ui/components/ui/card';

import { MerchantPage, MerchantPageHeader, MerchantSection } from '../components/page';
import { MerchantButton } from '../components/page/merchant-button';
import { getMerchantRouteMeta } from '../lib/navigation';
import { useOperatingHoursQuery, useReplaceOperatingHoursMutation } from '../lib/notifications';

export function meta(_: Route.MetaArgs) {
  return getMerchantRouteMeta('operating-hours');
}

const WEEKDAY_LABELS: Record<number, string> = {
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday',
  7: 'Sunday',
};

interface DayDraft {
  weekday: number;
  closed: boolean;
  open: string;
  close: string;
}

function minutesToTime(minute: number | null): string {
  if (minute === null) return '';
  const hours = Math.floor(minute / 60);
  const minutes = minute % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function timeToMinutes(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function defaultDraft(): DayDraft[] {
  return [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    closed: false,
    open: '08:00',
    close: '18:00',
  }));
}

export default function OperatingHoursRoute() {
  const query = useOperatingHoursQuery();
  const replace = useReplaceOperatingHoursMutation();
  const [draft, setDraft] = useState<DayDraft[] | null>(null);
  const [neverConfigured, setNeverConfigured] = useState(false);

  useEffect(() => {
    if (!query.data || draft) return;
    if (query.data.days.length === 0) {
      setNeverConfigured(true);
      setDraft(defaultDraft());
      return;
    }
    const byWeekday = new Map(query.data.days.map((day) => [day.weekday, day]));
    setDraft(
      [1, 2, 3, 4, 5, 6, 7].map((weekday) => {
        const row = byWeekday.get(weekday);
        if (!row) {
          return { weekday, closed: false, open: '08:00', close: '18:00' };
        }
        return {
          weekday,
          closed: row.closed,
          open: minutesToTime(row.openMinute) || '08:00',
          close: minutesToTime(row.closeMinute) || '18:00',
        };
      }),
    );
  }, [query.data, draft]);

  function updateDay(weekday: number, patch: Partial<DayDraft>) {
    setDraft(
      (current) =>
        current?.map((day) => (day.weekday === weekday ? { ...day, ...patch } : day)) ?? current,
    );
  }

  function validationError(): string | null {
    if (!draft) return 'Hours are still loading.';
    for (const day of draft) {
      if (day.closed) continue;
      const open = timeToMinutes(day.open);
      const close = timeToMinutes(day.close);
      if (open === null || close === null) {
        return `${WEEKDAY_LABELS[day.weekday]} needs valid opening and closing times.`;
      }
      if (open >= close) {
        return `${WEEKDAY_LABELS[day.weekday]} opening time must be before closing time. Overnight windows are not supported yet; mark the day closed instead.`;
      }
    }
    return null;
  }

  async function save() {
    if (!draft) return;
    const error = validationError();
    if (error) {
      toast.error('Hours cannot be saved', { description: error });
      return;
    }
    try {
      await replace.mutateAsync(
        draft.map((day) => ({
          weekday: day.weekday,
          closed: day.closed,
          openMinute: day.closed ? null : timeToMinutes(day.open),
          closeMinute: day.closed ? null : timeToMinutes(day.close),
        })),
      );
      setNeverConfigured(false);
      toast.success('Operating hours saved', {
        description:
          'Push and SMS interruptions now follow these hours in the Addis Ababa timezone.',
      });
    } catch {
      toast.error('Hours could not be saved', {
        description: 'Check your connection and try again.',
      });
    }
  }

  return (
    <MerchantPage width="narrow">
      <MerchantPageHeader
        title="Operating hours"
        description="Opening hours in the Addis Ababa timezone. Order alerts always reach the in-app notification history immediately; push and SMS interruptions wait for opening hours."
        actions={
          <MerchantButton
            type="button"
            onClick={() => void save()}
            disabled={!draft || replace.isPending || validationError() !== null}
          >
            {replace.isPending ? 'Saving…' : 'Save hours'}
          </MerchantButton>
        }
      />

      <MerchantSection
        title="Weekly hours"
        description={
          neverConfigured
            ? 'No hours are configured yet, so interruptions can arrive at any time. Save hours to quiet interruptions outside opening times.'
            : 'Days without saved hours are treated as always open.'
        }
      >
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Store opening windows</CardTitle>
            <CardDescription>
              Times use the Africa/Addis_Ababa timezone. Overnight windows are not supported in this
              release.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!draft ? (
              <p className="text-sm text-muted-foreground">Loading hours…</p>
            ) : (
              <ul className="space-y-3">
                {draft.map((day) => (
                  <li
                    key={day.weekday}
                    className="flex flex-col gap-2 rounded-lg border border-border px-3 py-3 sm:flex-row sm:items-center"
                  >
                    <div className="w-28 shrink-0 text-sm font-medium">
                      {WEEKDAY_LABELS[day.weekday]}
                    </div>
                    <div className="flex min-h-11 items-center gap-2 sm:min-h-0">
                      <Checkbox
                        id={`closed-${day.weekday}`}
                        checked={day.closed}
                        onCheckedChange={(checked) =>
                          updateDay(day.weekday, { closed: checked === true })
                        }
                      />
                      <label
                        htmlFor={`closed-${day.weekday}`}
                        className="cursor-pointer text-xs text-muted-foreground"
                      >
                        Closed
                      </label>
                    </div>
                    {!day.closed ? (
                      <div className="flex items-center gap-2">
                        <label className="text-xs text-muted-foreground">
                          <span className="sr-only">
                            {WEEKDAY_LABELS[day.weekday]} opening time
                          </span>
                          <Input
                            type="time"
                            value={day.open}
                            onChange={(event) =>
                              updateDay(day.weekday, { open: event.target.value })
                            }
                            className="min-h-11 w-auto sm:min-h-9"
                          />
                        </label>
                        <span className="text-xs text-muted-foreground">to</span>
                        <label className="text-xs text-muted-foreground">
                          <span className="sr-only">
                            {WEEKDAY_LABELS[day.weekday]} closing time
                          </span>
                          <Input
                            type="time"
                            value={day.close}
                            onChange={(event) =>
                              updateDay(day.weekday, { close: event.target.value })
                            }
                            className="min-h-11 w-auto sm:min-h-9"
                          />
                        </label>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </MerchantSection>
    </MerchantPage>
  );
}
