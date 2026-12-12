'use client';

/**
 * Provides the shared composable calendar primitive.
 *
 * @remarks
 * - **Scope:** shared shadcn-style date selection primitive.
 * - **Authority:** `react-day-picker` for accessible day-grid behavior, with local month/year navigation composition.
 * - **Invariants:** day semantics remain owned by `react-day-picker`; custom month/year controls are explicit buttons and respect configured bounds.
 */

import * as React from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { DayPicker, getDefaultClassNames, type DayButton, type Locale } from 'react-day-picker';

import { cn } from '@spareparts/ui/lib/utils';
import { Button } from './button';

const MONTH_INDEXES = Array.from({ length: 12 }, (_, index) => index);

/** Properties accepted by the shared calendar primitive. */
export type CalendarProps = React.ComponentProps<typeof DayPicker> & {
  /** Button variant used by the custom navigation controls. */
  buttonVariant?: React.ComponentProps<typeof Button>['variant'];
};

function monthName(localeCode: string | undefined, monthIndex: number) {
  return new Intl.DateTimeFormat(localeCode, { month: 'short' }).format(
    new Date(2024, monthIndex, 1),
  );
}

/**
 * Renders an accessible calendar with day, month, and year navigation modes.
 *
 * @param props - Calendar props forwarded to `react-day-picker`.
 * @param props.className - Optional classes applied to the calendar container.
 * @param props.classNames - Optional `react-day-picker` class overrides.
 * @param props.showOutsideDays - Whether trailing days from adjacent months are visible.
 * @param props.locale - Optional date locale used by day and month labels.
 * @param props.month - Optional controlled visible month.
 * @param props.onMonthChange - Called when the visible month changes.
 * @param props.defaultMonth - Initial visible month for uncontrolled usage.
 * @param props.startMonth - Earliest month available for navigation and selection.
 * @param props.endMonth - Latest month available for navigation and selection.
 * @param props.buttonVariant - Button variant used by custom navigation controls.
 * @returns A composable shadcn-style calendar.
 *
 * @remarks
 * The implementation adapts the customized Kafi calendar pattern while preserving this repository's
 * shared button, spacing, color, and responsive conventions. Selecting the visible month/year label
 * opens a twelve-year grid, then a month grid, and finally returns to the day grid.
 */
function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  locale,
  month: controlledMonth,
  onMonthChange,
  defaultMonth,
  startMonth,
  endMonth,
  buttonVariant = 'ghost',
  ...props
}: CalendarProps) {
  const defaultClassNames = getDefaultClassNames();
  const [view, setView] = React.useState<'days' | 'months' | 'years'>('days');
  const initialMonth = controlledMonth || defaultMonth || new Date();
  const [navDate, setNavDate] = React.useState<Date>(initialMonth);
  const [yearPageStart, setYearPageStart] = React.useState<number>(
    () => Math.floor(initialMonth.getFullYear() / 12) * 12,
  );
  const [viewYear, setViewYear] = React.useState<number>(() => initialMonth.getFullYear());

  React.useEffect(() => {
    if (controlledMonth) setNavDate(controlledMonth);
  }, [controlledMonth]);

  const handleMonthChange = (newDate: Date) => {
    setNavDate(newDate);
    onMonthChange?.(newDate);
  };

  const today = new Date();
  const startYear = startMonth ? startMonth.getFullYear() : 1900;
  const endYear = endMonth ? endMonth.getFullYear() : 2100;
  const localeCode = locale?.code;

  const handleToggleView = () => {
    if (view === 'days') {
      const year = navDate.getFullYear();
      setYearPageStart(Math.floor(year / 12) * 12);
      setView('years');
    } else if (view === 'months') {
      setYearPageStart(Math.floor(viewYear / 12) * 12);
      setView('years');
    } else {
      setView('days');
    }
  };

  const handlePrevious = () => {
    if (view === 'days') {
      handleMonthChange(new Date(navDate.getFullYear(), navDate.getMonth() - 1, 1));
    } else if (view === 'months') {
      setViewYear((previous) => Math.max(previous - 1, startYear));
    } else {
      setYearPageStart((previous) => Math.max(previous - 12, Math.floor(startYear / 12) * 12));
    }
  };

  const handleNext = () => {
    if (view === 'days') {
      handleMonthChange(new Date(navDate.getFullYear(), navDate.getMonth() + 1, 1));
    } else if (view === 'months') {
      setViewYear((previous) => Math.min(previous + 1, endYear));
    } else {
      setYearPageStart((previous) => Math.min(previous + 12, Math.floor(endYear / 12) * 12));
    }
  };

  const navigationLabel =
    view === 'days' ? 'month' : view === 'months' ? 'year' : 'twelve-year range';

  return (
    <div
      className={cn('w-fit max-w-full rounded-xl bg-card p-3 text-card-foreground', className)}
      data-slot="calendar"
    >
      <div className="relative mb-3 flex h-11 items-center justify-between px-1 sm:h-9">
        <Button
          aria-label={`Show previous ${navigationLabel}`}
          className="size-11 text-muted-foreground hover:text-foreground sm:size-7"
          disabled={
            view === 'years'
              ? yearPageStart <= startYear
              : view === 'months'
                ? viewYear <= startYear
                : false
          }
          onClick={handlePrevious}
          type="button"
          variant={buttonVariant}
        >
          <ChevronLeftIcon className="size-4" />
        </Button>

        <Button
          aria-label={
            view === 'days'
              ? 'Choose month and year'
              : view === 'months'
                ? 'Choose year'
                : 'Return to day calendar'
          }
          className="h-11 px-2 text-sm font-semibold hover:bg-accent hover:text-accent-foreground sm:h-8"
          onClick={handleToggleView}
          type="button"
          variant={buttonVariant}
        >
          {view === 'days' &&
            navDate.toLocaleString(localeCode, { month: 'short', year: 'numeric' })}
          {view === 'months' && viewYear}
          {view === 'years' && `${yearPageStart} to ${yearPageStart + 11}`}
        </Button>

        <Button
          aria-label={`Show next ${navigationLabel}`}
          className="size-11 text-muted-foreground hover:text-foreground sm:size-7"
          disabled={
            view === 'years'
              ? yearPageStart + 11 >= endYear
              : view === 'months'
                ? viewYear >= endYear
                : false
          }
          onClick={handleNext}
          type="button"
          variant={buttonVariant}
        >
          <ChevronRightIcon className="size-4" />
        </Button>
      </div>

      {view === 'years' ? (
        <div className="grid w-full grid-cols-3 gap-2">
          {Array.from({ length: 12 }, (_, index) => yearPageStart + index).map((year) => {
            const isSelected = navDate.getFullYear() === year;
            const isCurrentYear = today.getFullYear() === year;
            const isDisabled = year < startYear || year > endYear;

            return (
              <Button
                aria-pressed={isSelected}
                className={cn(
                  'h-11 w-full rounded-lg text-xs font-medium transition-colors sm:h-10',
                  !isSelected &&
                    isCurrentYear &&
                    'border border-primary/20 bg-accent/60 font-semibold text-accent-foreground',
                )}
                disabled={isDisabled}
                key={year}
                onClick={() => {
                  setViewYear(year);
                  setView('months');
                }}
                type="button"
                variant={isSelected ? 'default' : 'ghost'}
              >
                {year}
              </Button>
            );
          })}
        </div>
      ) : null}

      {view === 'months' ? (
        <div className="grid w-full grid-cols-3 gap-2">
          {MONTH_INDEXES.map((monthIndex) => {
            const label = monthName(localeCode, monthIndex);
            const isSelected =
              navDate.getFullYear() === viewYear && navDate.getMonth() === monthIndex;
            const isCurrentMonth =
              today.getFullYear() === viewYear && today.getMonth() === monthIndex;
            const isDisabled =
              (startMonth &&
                (viewYear < startYear ||
                  (viewYear === startYear && monthIndex < startMonth.getMonth()))) ||
              (endMonth &&
                (viewYear > endYear || (viewYear === endYear && monthIndex > endMonth.getMonth())));

            return (
              <Button
                aria-pressed={isSelected}
                className={cn(
                  'h-11 w-full rounded-lg text-xs font-medium transition-colors sm:h-10',
                  !isSelected &&
                    isCurrentMonth &&
                    'border border-primary/20 bg-accent/60 font-semibold text-accent-foreground',
                )}
                disabled={Boolean(isDisabled)}
                key={label}
                onClick={() => {
                  handleMonthChange(new Date(viewYear, monthIndex, 1));
                  setView('days');
                }}
                type="button"
                variant={isSelected ? 'default' : 'ghost'}
              >
                {label}
              </Button>
            );
          })}
        </div>
      ) : null}

      {view === 'days' ? (
        <div className="w-full overflow-x-auto">
          <DayPicker
            month={navDate}
            onMonthChange={handleMonthChange}
            showOutsideDays={showOutsideDays}
            className="p-0"
            locale={locale}
            startMonth={startMonth}
            endMonth={endMonth}
            classNames={{
              root: cn('w-full', defaultClassNames.root),
              months: cn('flex w-full flex-col gap-4 md:flex-row', defaultClassNames.months),
              month: cn('flex w-full flex-col gap-2 md:flex-1', defaultClassNames.month),
              nav: 'hidden',
              month_caption: 'hidden',
              month_grid: cn('w-full border-collapse', defaultClassNames.month_grid),
              weekdays: cn('mb-1 flex justify-between', defaultClassNames.weekdays),
              weekday: cn(
                'w-11 text-center text-xs font-medium text-muted-foreground select-none sm:w-10',
                defaultClassNames.weekday,
              ),
              week: cn('mt-1 flex w-full justify-between', defaultClassNames.week),
              day: cn(
                'group/day relative p-0 text-center text-sm select-none',
                defaultClassNames.day,
              ),
              today: cn(
                'rounded-md bg-accent font-bold text-accent-foreground',
                defaultClassNames.today,
              ),
              outside: cn('text-muted-foreground/40', defaultClassNames.outside),
              disabled: cn('text-muted-foreground/30', defaultClassNames.disabled),
              ...classNames,
            }}
            components={{
              DayButton: ({ ...dayButtonProps }) => (
                <CalendarDayButton locale={locale} {...dayButtonProps} />
              ),
            }}
            {...props}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Renders one calendar day using the shared button primitive.
 *
 * @param props - Day-button props supplied by `react-day-picker`.
 * @param props.className - Optional classes applied to the day button.
 * @param props.day - Day object supplied by `react-day-picker`.
 * @param props.modifiers - Selection, range, and state modifiers for the day.
 * @param props.locale - Optional locale used for machine-readable day metadata.
 * @returns A styled accessible day button.
 */
function CalendarDayButton({
  className,
  day,
  modifiers,
  locale,
  ...props
}: React.ComponentProps<typeof DayButton> & { locale?: Partial<Locale> }) {
  const defaultClassNames = getDefaultClassNames();

  return (
    <Button
      variant="ghost"
      data-day={day.date.toLocaleDateString(locale?.code)}
      data-selected-single={
        modifiers.selected &&
        !modifiers.range_start &&
        !modifiers.range_end &&
        !modifiers.range_middle
      }
      data-range-start={modifiers.range_start}
      data-range-end={modifiers.range_end}
      data-range-middle={modifiers.range_middle}
      className={cn(
        'size-11 rounded-md border-none p-0 font-normal transition-colors sm:size-10',
        'data-[selected-single=true]:bg-primary data-[selected-single=true]:font-semibold data-[selected-single=true]:text-primary-foreground',
        'data-[range-start=true]:rounded-r-none data-[range-start=true]:bg-primary data-[range-start=true]:text-primary-foreground',
        'data-[range-end=true]:rounded-l-none data-[range-end=true]:bg-primary data-[range-end=true]:text-primary-foreground',
        'data-[range-middle=true]:rounded-none data-[range-middle=true]:bg-accent/35 data-[range-middle=true]:text-foreground',
        defaultClassNames.day,
        className,
      )}
      {...props}
    />
  );
}

export { Calendar, CalendarDayButton };
