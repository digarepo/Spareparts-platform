'use client';

/**
 * Provides the shared controlled date-range picker.
 *
 * @remarks
 * - **Scope:** shared shadcn-style date-range composition.
 * - **Authority:** caller-controlled `DateRange` values; this primitive performs no persistence or URL serialization.
 * - **Invariants:** cancel never mutates the caller value, confirm commits one draft atomically, and clear is explicit.
 */

import * as React from 'react';
import { CalendarDays } from 'lucide-react';
import type { DateRange, Matcher } from 'react-day-picker';

export type { DateRange } from 'react-day-picker';

import { useIsMobile } from '../../hooks/use-mobile';
import { cn } from '@spareparts/ui/lib/utils';
import { Button } from './button';
import { Calendar } from './calendar';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

/** Properties for the controlled date-range picker. */
export interface DateRangePickerProps {
  /** Currently committed inclusive date range. */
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

/**
 * Formats a date using the shared compact administrative display format.
 *
 * @param date - Date to format.
 * @returns A deterministic human-readable date label or an empty string.
 */
export function formatCalendarDate(date?: Date) {
  return date
    ? date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    : '';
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

function formatRange(value?: DateRange) {
  if (!value?.from && !value?.to) return '';
  if (!value.from) return `Until ${formatCalendarDate(value.to)}`;
  const from = formatCalendarDate(value.from);
  return value.to ? `${from} to ${formatCalendarDate(value.to)}` : `From ${from}`;
}

/**
 * Renders a controlled inclusive date-range picker with explicit draft confirmation.
 *
 * @param props - Picker props.
 * @returns A responsive shadcn-style date-range popover picker.
 *
 * @remarks
 * The calendar displays one month on narrow touch screens and two months on larger screens unless
 * `numberOfMonths` is supplied. Open-ended ranges are supported by confirming after selecting only
 * a start date.
 */
export function DateRangePicker(props: DateRangePickerProps) {
  const {
    value,
    onChange,
    placeholder = 'Select a range',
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

  React.useEffect(() => {
    if (open) setDraft(value);
  }, [open, value]);

  const disabledMatchers: Matcher[] = [
    ...(minDate ? [{ before: startOfDay(minDate) }] : []),
    ...(maxDate ? [{ after: endOfDay(maxDate) }] : []),
    ...disabledRanges.flatMap((range) =>
      range.from && range.to ? [{ from: range.from, to: range.to }] : [],
    ),
  ];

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
          onSelect={setDraft}
          numberOfMonths={numberOfMonths ?? (isMobile ? 1 : 2)}
          disabled={disabledMatchers.length > 0 ? disabledMatchers : undefined}
          defaultMonth={draft?.from ?? minDate ?? new Date()}
          startMonth={minDate ?? undefined}
          endMonth={maxDate ?? undefined}
        />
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
