'use client';

/**
 * Provides the shared controlled date-time range picker.
 *
 * @remarks
 * - **Scope:** shared shadcn-style date-time range composition.
 * - **Authority:** caller-controlled `DateRange` values; this primitive performs no persistence or URL serialization.
 * - **Invariants:** cancel never mutates the caller value, confirm commits one draft atomically, and clear is explicit.
 */

import * as React from 'react';
import { CalendarDays, Clock } from 'lucide-react';
import type { DateRange, Matcher } from 'react-day-picker';

import { useIsMobile } from '../../hooks/use-mobile';
import { cn } from '@spareparts/ui/lib/utils';
import { Button } from './button';
import { Calendar } from './calendar';
import { formatCalendarDateTime, TIME_OPTIONS, withTime } from './date-time-picker';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select';

/** Properties for the controlled date-time range picker. */
export interface DateTimeRangePickerProps {
  /** Currently committed inclusive date-time range. */
  value?: DateRange;
  /** Called once with the confirmed draft range. */
  onChange: (range?: DateRange) => void;
  /** Placeholder shown when no start date is selected. */
  placeholder?: string;
  /** Disables the trigger and prevents editing. */
  disabled?: boolean;
  /** Earliest selectable calendar day. */
  minDate?: Date | null;
  /** Latest selectable calendar day. */
  maxDate?: Date | null;
  /** Additional inclusive disabled ranges. */
  disabledRanges?: DateRange[];
  /** Optional trigger element ID. */
  id?: string;
  /** Accessible trigger label. */
  'aria-label'?: string;
  /** Optional trigger classes. */
  className?: string;
  /** Number of displayed months; defaults to one on mobile and two on larger screens. */
  numberOfMonths?: number;
}

function formatRange(value?: DateRange): string {
  if (!value?.from && !value?.to) return '';
  if (!value.from) return value.to ? `Until ${formatCalendarDateTime(value.to)}` : '';
  const from = formatCalendarDateTime(value.from);
  return value.to ? `${from} to ${formatCalendarDateTime(value.to)}` : `From ${from}`;
}

function formatTime(value: Date): string {
  return `${String(value.getHours()).padStart(2, '0')}:${String(value.getMinutes()).padStart(2, '0')}`;
}

function startOfDay(value: Date): Date {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function endOfDay(value: Date): Date {
  const date = new Date(value);
  date.setHours(23, 59, 59, 999);
  return date;
}

/**
 * Renders a controlled date-time range picker with explicit draft confirmation.
 *
 * @param props - Picker props.
 * @returns A responsive shadcn-style date-time range popover picker.
 */
export function DateTimeRangePicker(props: DateTimeRangePickerProps) {
  const {
    value,
    onChange,
    placeholder = 'Select date and time range',
    disabled,
    minDate,
    maxDate,
    disabledRanges = [],
    id,
    className,
    numberOfMonths,
  } = props;
  const isMobile = useIsMobile();
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  const [popoverSide, setPopoverSide] = React.useState<'top' | 'bottom'>('bottom');
  const [draft, setDraft] = React.useState<DateRange | undefined>(value);
  const [startTime, setStartTime] = React.useState(value?.from ? formatTime(value.from) : '00:00');
  const [endTime, setEndTime] = React.useState(value?.to ? formatTime(value.to) : '00:00');

  React.useEffect(() => {
    if (open) {
      setDraft(value);
      setStartTime(value?.from ? formatTime(value.from) : '00:00');
      setEndTime(value?.to ? formatTime(value.to) : '00:00');
    }
  }, [open, value]);

  const disabledMatchers: Matcher[] = [
    ...(minDate ? [{ before: startOfDay(minDate) }] : []),
    ...(maxDate ? [{ after: endOfDay(maxDate) }] : []),
    ...disabledRanges.flatMap((range) =>
      range.from && range.to ? [{ from: range.from, to: range.to }] : [],
    ),
  ];

  function handleRangeChange(next?: DateRange) {
    setDraft({
      from: next?.from ? withTime(next.from, startTime) : undefined,
      to: next?.to ? withTime(next.to, endTime) : undefined,
    });
  }

  function handleStartTime(next: string) {
    setStartTime(next);
    if (draft?.from) setDraft({ ...draft, from: withTime(draft.from, next) });
  }

  function handleEndTime(next: string) {
    setEndTime(next);
    if (draft?.to) setDraft({ ...draft, to: withTime(draft.to, next) });
  }

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const bottomSpace = window.innerHeight - rect.bottom - 8;
      const topSpace = rect.top - 8;
      setPopoverSide(bottomSpace >= 420 || bottomSpace >= topSpace ? 'bottom' : 'top');
    }
    setOpen(nextOpen);
  }

  function handleConfirm() {
    onChange(draft);
    setOpen(false);
  }

  function handleCancel() {
    setDraft(value);
    setStartTime(value?.from ? formatTime(value.from) : '00:00');
    setEndTime(value?.to ? formatTime(value.to) : '00:00');
    setOpen(false);
  }

  function handleClear() {
    setDraft(undefined);
    onChange(undefined);
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          aria-label={props['aria-label'] ?? placeholder}
          className={cn(
            'w-full justify-start text-left font-medium',
            !value?.from && !value?.to && 'font-normal text-muted-foreground',
            className,
          )}
          disabled={disabled}
          id={id}
          ref={triggerRef}
          type="button"
          variant="outline"
        >
          <CalendarDays aria-hidden="true" className="size-4" />
          <span className="truncate">
            {value?.from || value?.to ? formatRange(value) : placeholder}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="max-h-(--radix-popover-content-available-height) w-auto max-w-[calc(100vw-1rem)] overflow-x-hidden overflow-y-auto p-0"
        collisionPadding={8}
        side={popoverSide}
      >
        <Calendar
          mode="range"
          selected={draft}
          onSelect={handleRangeChange}
          numberOfMonths={numberOfMonths ?? (isMobile ? 1 : 2)}
          disabled={disabledMatchers.length > 0 ? disabledMatchers : undefined}
          defaultMonth={draft?.from ?? minDate ?? new Date()}
          startMonth={minDate ?? undefined}
          endMonth={maxDate ?? undefined}
        />
        <div className="grid gap-3 border-t p-3 sm:grid-cols-2">
          <TimeSelect
            id={`${id ?? 'date-time-range'}-start-time`}
            label="Start time"
            value={startTime}
            onChange={handleStartTime}
            disabled={!draft?.from && !draft?.to}
          />
          <TimeSelect
            id={`${id ?? 'date-time-range'}-end-time`}
            label="End time"
            value={endTime}
            onChange={handleEndTime}
            disabled={!draft?.to}
          />
        </div>
        <div className="sticky bottom-0 flex items-center justify-between gap-2 border-t bg-popover p-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleClear}
            disabled={!value?.from && !value?.to && !draft?.from && !draft?.to}
          >
            Clear
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={handleCancel}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleConfirm}
              disabled={!draft?.from && !draft?.to}
            >
              Confirm
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Properties for one time-selector row. */
interface TimeSelectProps {
  /** Select trigger ID. */
  id: string;
  /** Visible time label. */
  label: string;
  /** Selected `HH:mm` value. */
  value: string;
  /** Called when the time changes. */
  onChange: (value: string) => void;
  /** Whether selection is unavailable. */
  disabled?: boolean;
}

/**
 * Renders one labeled thirty-minute increment time selector.
 *
 * @param props - Time selector props.
 * @returns A labeled shadcn select control.
 */
function TimeSelect(props: TimeSelectProps) {
  const { id, label, value, onChange, disabled } = props;
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="flex items-center gap-2 text-sm font-medium">
        <Clock aria-hidden="true" className="size-4 text-muted-foreground" />
        {label}
      </label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {TIME_OPTIONS.map((time) => (
            <SelectItem key={time} value={time}>
              {time}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
