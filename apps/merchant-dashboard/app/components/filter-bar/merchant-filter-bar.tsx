/**
 * Provides reusable URL-backed filter controls for merchant-dashboard list pages.
 *
 * @remarks
 * - **Scope:** merchant-dashboard query-state composition.
 * - **Authority:** the browser URL is the shareable source of truth for managed filter values.
 * - **Invariants:** unrelated query parameters are preserved, empty values are removed, and page-like pagination state is reset when filters change.
 */

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Search, X } from 'lucide-react';

import { MerchantButton } from '@/components/page';
import { type DateRange } from '@spareparts/ui/components/ui/date-range-picker';
import { DateRangePicker } from '@spareparts/ui/components/ui/date-range-picker';
import { Input } from '@spareparts/ui/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@spareparts/ui/components/ui/select';
import { cn } from '@spareparts/ui/lib/utils';
import { Field, FieldLabel, FieldLegend, FieldSet } from '@spareparts/ui/components/ui/field';

const allSelectValue = '__all';

/** Configuration for the URL-backed text search control. */
export interface MerchantFilterBarSearchConfig {
  /** Query parameter key; defaults to `q`. */
  key?: string;
  /** Accessible input label. */
  label?: string;
  /** Placeholder copy describing searchable records. */
  placeholder?: string;
  /** Debounce in milliseconds before text is reflected in the URL. */
  debounceMs?: number;
}

/** One selectable filter option. */
export interface MerchantFilterBarSelectOption {
  /** Shareable query-string value. */
  value: string;
  /** Visible option label. */
  label: string;
}

/** Configuration for a URL-backed select filter. */
export interface MerchantFilterBarSelectFilterConfig {
  type: 'select';
  /** Query parameter key. */
  key: string;
  /** Accessible and visible filter label. */
  label: string;
  /** Ordered filter options. */
  options: readonly MerchantFilterBarSelectOption[];
  /** Label for the unfiltered choice. */
  allLabel?: string;
}

/** Configuration for a URL-backed inclusive date-range filter. */
export interface MerchantFilterBarDateRangeFilterConfig {
  type: 'date-range';
  /** Logical filter key used to derive default `key_from` and `key_to` parameters. */
  key: string;
  /** Accessible and visible filter label. */
  label: string;
  /** Optional custom start-date query parameter key. */
  fromKey?: string;
  /** Optional custom end-date query parameter key. */
  toKey?: string;
}

/** Filter configuration accepted by the reusable filter bar. */
export type MerchantFilterBarFilterConfig =
  | MerchantFilterBarSelectFilterConfig
  | MerchantFilterBarDateRangeFilterConfig;

/** Properties for the URL-backed admin filter bar. */
export interface MerchantFilterBarProps {
  /** Search configuration; pass `false` to hide text search. */
  search?: MerchantFilterBarSearchConfig | false;
  /** Ordered select and date-range filters. */
  filters?: readonly MerchantFilterBarFilterConfig[];
  /**
   * Optional leading control consolidated into the same compact row, for
   * example a segmented list selector, so scanning controls share one bar.
   */
  leading?: React.ReactNode;
  /** Optional classes applied to the filter region. */
  className?: string;
}

function setOrDeleteParam(params: URLSearchParams, key: string, value: string | null | undefined) {
  if (value == null || value === '') params.delete(key);
  else params.set(key, value);
}

function dateKeys(filter: MerchantFilterBarDateRangeFilterConfig) {
  return {
    from: filter.fromKey ?? `${filter.key}_from`,
    to: filter.toKey ?? `${filter.key}_to`,
  };
}

function allSelectValueFor(options: readonly MerchantFilterBarSelectOption[]) {
  let value = allSelectValue;
  while (options.some((option) => option.value === value)) value = `_${value}`;
  return value;
}

function parseDateParam(value: string | null): Date | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const [year = 0, month = 0, day = 0] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? date
    : undefined;
}

function formatDateParam(date: Date | undefined): string | null {
  if (!date) return null;
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Renders reusable text, select, and date-range filters reflected in URL search parameters.
 *
 * @param props - Component props.
 * @param props.search - Search configuration or `false` to hide text search.
 * @param props.filters - Ordered select and date-range filters.
 * @param props.className - Optional classes applied to the filter region.
 * @returns A responsive URL-backed filter bar.
 *
 * @remarks
 * Text input is debounced so typing does not create noisy history entries. Discrete select and
 * date controls update immediately. All managed changes remove the conventional `page` parameter
 * so a list does not remain on an invalid page after its result set changes.
 */
export function MerchantFilterBar({ search, filters = [], leading, className }: MerchantFilterBarProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const searchKey = search === false ? undefined : (search?.key ?? 'q');
  const searchValue = searchKey ? (searchParams.get(searchKey) ?? '') : '';
  const [searchDraft, setSearchDraft] = useState(searchValue);
  const debounceMs = search === false ? 300 : (search?.debounceMs ?? 300);

  useEffect(() => {
    setSearchDraft(searchValue);
  }, [searchValue]);

  useEffect(() => {
    if (!searchKey || searchDraft === searchValue) return undefined;
    const timeout = window.setTimeout(() => {
      const next = new URLSearchParams(searchParams);
      setOrDeleteParam(next, searchKey, searchDraft.trim());
      next.delete('page');
      setSearchParams(next, { replace: true });
    }, debounceMs);
    return () => window.clearTimeout(timeout);
  }, [debounceMs, searchDraft, searchKey, searchParams, searchValue, setSearchParams]);

  const managedKeys = useMemo(() => {
    const keys = filters.flatMap((filter) =>
      filter.type === 'select' ? [filter.key] : Object.values(dateKeys(filter)),
    );
    return searchKey ? [searchKey, ...keys] : keys;
  }, [filters, searchKey]);

  const hasActiveFilters = managedKeys.some((key) => Boolean(searchParams.get(key)));

  const updateFilter = (key: string, value: string | null | undefined) => {
    const next = new URLSearchParams(searchParams);
    setOrDeleteParam(next, key, value);
    next.delete('page');
    setSearchParams(next);
  };

  const updateDateRange = (filter: MerchantFilterBarDateRangeFilterConfig, range?: DateRange) => {
    const keys = dateKeys(filter);
    const next = new URLSearchParams(searchParams);
    setOrDeleteParam(next, keys.from, formatDateParam(range?.from));
    setOrDeleteParam(next, keys.to, formatDateParam(range?.to));
    next.delete('page');
    setSearchParams(next);
  };

  const resetFilters = () => {
    const next = new URLSearchParams(searchParams);
    managedKeys.forEach((key) => next.delete(key));
    next.delete('page');
    setSearchParams(next);
  };

  return (
    <section
      aria-label="List filters"
      className={cn('rounded-xl border bg-card p-3 shadow-xs', className)}
      data-slot="merchant-filter-bar"
      role="search"
    >
      <div className="grid gap-3 sm:grid-cols-2 xl:flex xl:flex-wrap xl:items-end">
        {leading ? (
          <div className="min-w-0 sm:col-span-2 xl:col-span-auto xl:self-end">{leading}</div>
        ) : null}
        {search !== false ? (
          <div
            className="min-w-0 sm:col-span-2 xl:min-w-72 xl:max-w-md xl:flex-1"
            data-slot="merchant-filter-bar-search"
          >
            <FieldLabel
              className="mb-1.5 block text-xs font-medium text-muted-foreground"
              htmlFor={`filter-${searchKey}`}
            >
              {search?.label ?? 'Search'}
            </FieldLabel>
            <div className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                className="h-11 pl-9 sm:h-7"
                id={`filter-${searchKey}`}
                onChange={(event) => setSearchDraft(event.target.value)}
                placeholder={search?.placeholder ?? 'Search records'}
                type="search"
                value={searchDraft}
              />
            </div>
          </div>
        ) : null}

        {filters.map((filter) => {
          if (filter.type === 'select') {
            const allValue = allSelectValueFor(filter.options);
            const rawValue = searchParams.get(filter.key);
            const value =
              rawValue && filter.options.some((option) => option.value === rawValue)
                ? rawValue
                : allValue;
            return (
              <div
                className="min-w-0 xl:w-52"
                data-slot="merchant-filter-bar-select"
                key={filter.key}
              >
                <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                  {filter.label}
                </span>
                <Select
                  onValueChange={(nextValue) =>
                    updateFilter(filter.key, nextValue === allValue ? null : nextValue)
                  }
                  value={value}
                >
                  <SelectTrigger aria-label={filter.label} className="min-h-11 w-full sm:min-h-7">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={allValue}>{filter.allLabel ?? 'All'}</SelectItem>
                    {filter.options.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            );
          }

          const keys = dateKeys(filter);
          const fromValue = searchParams.get(keys.from) ?? '';
          const toValue = searchParams.get(keys.to) ?? '';
          return (
            <FieldSet
              className="min-w-0 sm:col-span-2 xl:w-72 xl:col-span-auto"
              data-slot="merchant-filter-bar-date-range"
              key={filter.key}
            >
              <FieldLegend
                variant="label"
                className="mb-1.5 text-xs leading-4! font-medium text-muted-foreground"
              >
                {filter.label}
              </FieldLegend>
              <DateRangePicker
                aria-label={`${filter.label} range`}
                className="h-11 sm:h-7"
                onChange={(range) => updateDateRange(filter, range)}
                placeholder={`Select ${filter.label.toLowerCase()}`}
                value={{ from: parseDateParam(fromValue), to: parseDateParam(toValue) }}
              />
            </FieldSet>
          );
        })}

        {hasActiveFilters ? (
          <MerchantButton
            className="sm:col-span-2 sm:justify-self-end xl:col-span-auto xl:ml-auto"
            data-slot="merchant-filter-bar-reset"
            onClick={resetFilters}
            type="button"
            variant="ghost"
          >
            <X aria-hidden="true" />
            Reset
          </MerchantButton>
        ) : null}
      </div>
    </section>
  );
}
