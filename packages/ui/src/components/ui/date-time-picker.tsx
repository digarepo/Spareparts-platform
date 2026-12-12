'use client';

/**
 * Provides shared date-time selection primitives built on the customized calendar.
 *
 * @remarks
 * - **Scope:** shared shadcn-style date-time composition.
 * - **Authority:** caller-controlled `Date` values; this primitive performs no persistence or URL serialization.
 * - **Invariants:** cancel never mutates the caller value, confirm commits one draft atomically, and clear is explicit.
 */

import * as React from 'react';
import { CalendarDays, Clock } from 'lucide-react';
import type { Matcher } from 'react-day-picker';

import { cn } from '@spareparts/ui/lib/utils';
import { Button } from './button';
import { Calendar } from './calendar';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select';

/** Thirty-minute time options presented by the shared time selector. */
export const TIME_OPTIONS = Array.from({ length: 48 }, (_, index) => {
  const hour = String(Math.floor(index / 2)).padStart(2, '0');
  const minute = index % 2 === 0 ? '00' : '30';
  return `${hour}:${minute}`;
});

/** Properties for the controlled date-time picker. */
export interface DateTimePickerProps {
  /** Currently committed date-time value. */
  value?: Date;
  /** Called once with the confirmed draft value. */
  onChange: (value?: Date) => void;
  /** Placeholder shown when no value is selected. */
  placeholder?: string;
  /** Disables the trigger and prevents editing. */
  disabled?: boolean;
  /** Earliest selectable calendar day. */
  minDate?: Date;
  /** Latest selectable calendar day. */
  maxDate?: Date;
  /** Optional trigger element ID. */
  id?: string;
  /** Accessible trigger label. */
  'aria-label'?: string;
  /** Optional trigger classes. */
  className?: string;
}

/**
 * Formats a date-time value using the shared compact administrative display format.
 *
 * @param value - Date-time value to format.
 * @returns A deterministic human-readable date-time label.
 */
export function formatCalendarDateTime(value: Date): string {
  return value.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Returns a copy of a date with the selected hour and minute applied.
 *
 * @param date - Source date.
 * @param time - Time in `HH:mm` format.
 * @returns A copied date with the requested local time.
 */
export function withTime(date: Date, time: string): Date {
  const next = new Date(date);
  const [hours, minutes] = time.split(':').map(Number);
  next.setHours(hours || 0, minutes || 0, 0, 0);
  return next;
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
 * Renders a controlled date-time picker with explicit draft, cancel, clear, and confirm behavior.
 *
 * @param props - Picker props.
 * @returns A shadcn-style date-time popover picker.
 */
export function DateTimePicker(props: DateTimePickerProps) {
  const {
    value,
    onChange,
    placeholder = 'Select date and time',
    disabled,
    minDate,
    maxDate,
    id,
    className,
  } = props;
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [open, setOpen] = React.useState(false);
  const [popoverSide, setPopoverSide] = React.useState<'top' | 'bottom'>('bottom');
  const [draft, setDraft] = React.useState<Date | undefined>(value);
  const [draftTime, setDraftTime] = React.useState(value ? formatTime(value) : '00:00');

  React.useEffect(() => {
    if (open) {
      setDraft(value);
      setDraftTime(value ? formatTime(value) : '00:00');
    }
  }, [open, value]);

  const disabledDates: Matcher[] = [
    ...(minDate ? [{ before: startOfDay(minDate) }] : []),
    ...(maxDate ? [{ after: endOfDay(maxDate) }] : []),
  ];

  function handleDateChange(next?: Date) {
    setDraft(next ? withTime(next, draftTime) : undefined);
  }

  function handleTimeChange(nextTime: string) {
    setDraftTime(nextTime);
    if (draft) setDraft(withTime(draft, nextTime));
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
    onChange(draft ? withTime(draft, draftTime) : undefined);
    setOpen(false);
  }

  function handleCancel() {
    setDraft(value);
    setDraftTime(value ? formatTime(value) : '00:00');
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
            !value && 'font-normal text-muted-foreground',
            className,
          )}
          disabled={disabled}
          id={id}
          ref={triggerRef}
          type="button"
          variant="outline"
        >
          <CalendarDays aria-hidden="true" className="size-4" />
          <span className="truncate">{value ? formatCalendarDateTime(value) : placeholder}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="max-h-(--radix-popover-content-available-height) w-auto max-w-[calc(100vw-1rem)] overflow-x-hidden overflow-y-auto p-0"
        collisionPadding={8}
        side={popoverSide}
      >
        <Calendar
          mode="single"
          selected={draft}
          onSelect={handleDateChange}
          defaultMonth={draft ?? minDate ?? new Date()}
          startMonth={minDate}
          endMonth={maxDate}
          disabled={disabledDates.length > 0 ? disabledDates : undefined}
        />
        <div className="space-y-2 border-t p-3">
          <label
            htmlFor={`${id ?? 'date-time'}-time`}
            className="flex items-center gap-2 text-sm font-medium"
          >
            <Clock aria-hidden="true" className="size-4 text-muted-foreground" />
            Time
          </label>
          <Select value={draftTime} onValueChange={handleTimeChange} disabled={!draft}>
            <SelectTrigger id={`${id ?? 'date-time'}-time`} className="w-full">
              <SelectValue placeholder="Select time" />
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
        <div className="sticky bottom-0 flex items-center justify-between gap-2 border-t bg-popover p-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleClear}
            disabled={!value && !draft}
          >
            Clear
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={handleCancel}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={handleConfirm} disabled={!draft}>
              Confirm
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
