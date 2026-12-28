/**
 * Provides the reusable operational data-table composition for merchant-dashboard routes.
 *
 * @remarks
 * - **Scope:** merchant-dashboard presentation.
 * - **Authority:** caller-owned data, column definitions, server state, empty copy, and recovery actions.
 * - **Invariants:** this component never fetches data, never fabricates totals, preserves semantic table markup, and adapts narrow viewports without hiding essential operational context by default.
 */

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';

import { formatResultRange, usePagedResultsFocus } from '../../lib/pagination/paged-results';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Columns3,
  Search,
} from 'lucide-react';
import {
  useTable,
  type Column,
  type ColumnDef,
  type ColumnFiltersState,
  type ColumnVisibilityState,
  type PaginationState,
  type Row,
  type SortingState,
  type Updater,
} from '@tanstack/react-table';

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@spareparts/ui/components/ui/dropdown-menu';
import { Input } from '@spareparts/ui/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@spareparts/ui/components/ui/select';
import { Skeleton } from '@spareparts/ui/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@spareparts/ui/components/ui/table';
import { cn } from '@spareparts/ui/lib/utils';

import { MerchantButton } from '@/components/page';
import {
  adminDataTableFeatures,
  type MerchantDataTableColumnMeta,
  type MerchantDataTableFeatures,
} from '../../lib/table/merchant-table-features';

/** Configuration for the optional global search control. */
export interface MerchantDataTableSearchConfig {
  /** Controlled search value used for URL- or server-owned filtering. */
  value?: string;
  /** Initial value for internally managed client filtering. */
  defaultValue?: string;
  /** Called whenever the search value changes. */
  onValueChange?: (value: string) => void;
  /** Placeholder copy describing the searchable records. */
  placeholder?: string;
  /** Accessible input label. */
  label?: string;
  /** Marks filtering as server-owned so rows are not filtered a second time locally. */
  manualFiltering?: boolean;
}

/** Configuration for optional pagination. */
export interface MerchantDataTablePaginationConfig {
  /** Client pagination processes loaded rows; server pagination is owned by the caller. */
  mode?: 'client' | 'server';
  /** Controlled zero-based page index for server or externally owned pagination. */
  pageIndex?: number;
  /** Controlled or initial rows-per-page value. */
  pageSize?: number;
  /** Known server page count; use `-1` when unknown. */
  pageCount?: number;
  /** Known server row count used to calculate page count and result copy. */
  rowCount?: number;
  /** Called with the complete pagination state whenever page or size changes. */
  onPaginationChange?: (pagination: PaginationState) => void;
  /** Allowed rows-per-page choices. */
  pageSizeOptions?: readonly number[];
}

/** Configuration for route-controlled column filtering behavior. */
export interface MerchantDataTableFilteringConfig {
  /** Controlled column-filter state. */
  state?: ColumnFiltersState;
  /** Initial uncontrolled column-filter state. */
  defaultState?: ColumnFiltersState;
  /** Called whenever column filters change. */
  onStateChange?: (filters: ColumnFiltersState) => void;
  /** Marks filtering as server-owned so rows are not filtered a second time locally. */
  manualFiltering?: boolean;
}

/** Configuration for sorting behavior. */
export interface MerchantDataTableSortingConfig {
  /** Controlled sorting state. */
  state?: SortingState;
  /** Initial uncontrolled sorting state. */
  defaultState?: SortingState;
  /** Called whenever sorting changes. */
  onStateChange?: (sorting: SortingState) => void;
  /** Marks sorting as server-owned so rows are not sorted a second time locally. */
  manualSorting?: boolean;
}

/** Configuration for column visibility behavior. */
export interface MerchantDataTableColumnVisibilityConfig {
  /** Controlled visibility state keyed by column identifier. */
  state?: ColumnVisibilityState;
  /** Initial uncontrolled visibility state keyed by column identifier. */
  defaultState?: ColumnVisibilityState;
  /** Called whenever visibility changes. */
  onStateChange?: (visibility: ColumnVisibilityState) => void;
}

/** Properties for the reusable merchant-dashboard data table. */
export interface MerchantDataTableProps<TData extends object> {
  /** Stable strongly typed column definitions owned by the route. */
  columns: Array<ColumnDef<MerchantDataTableFeatures, TData, unknown>>;
  /** Rows already validated and selected by the caller. */
  data: readonly TData[];
  /** Accessible table caption; visually hidden because route sections already provide visible headings. */
  caption: string;
  /** Optional aria label used when a caller intentionally omits visible caption copy. */
  ariaLabel?: string;
  /** Whether rows are being loaded. */
  isLoading?: boolean;
  /** Number of skeleton rows shown while loading. */
  loadingRowCount?: number;
  /** Empty-state content shown after loading completes with no rows. */
  emptyState?: ReactNode;
  /** Optional degraded/partial-data banner owned by the caller. */
  banner?: ReactNode;
  /** Optional toolbar content such as route-specific filters and actions. */
  toolbar?: ReactNode;
  /** Search control configuration; pass `false` to hide the default search control. */
  search?: MerchantDataTableSearchConfig | false;
  /** Optional route-controlled column-filter state; visual filter controls remain caller-owned toolbar content. */
  filtering?: MerchantDataTableFilteringConfig;
  /** Pagination configuration; omit for client pagination, pass `false` for unpaginated tables. */
  pagination?: MerchantDataTablePaginationConfig | false;
  /** Sorting configuration; omit for client sorting, pass `false` to disable sorting. */
  sorting?: MerchantDataTableSortingConfig | false;
  /** Column visibility control configuration; omit or pass `true` for the default control. */
  columnVisibility?: boolean | MerchantDataTableColumnVisibilityConfig;
  /** Narrow-viewport presentation. `table` scrolls horizontally; `cards` uses comparison-friendly stacked records. */
  mobileLayout?: 'table' | 'cards';
  /** Keeps the first column visible while wide comparison tables scroll horizontally. */
  stickyFirstColumn?: boolean;
  /** Keeps column headers visible while long unpaginated tables move through page scroll. */
  stickyHeader?: boolean;
  /** Row density for operational scanning. */
  density?: 'comfortable' | 'compact';
  /** Called when a row is activated by pointer, Enter, or Space. */
  onRowClick?: (row: TData) => void;
  /** Accessible activation text rendered visually hidden inside the row content. */
  rowClickLabel?: (row: TData) => string;
  /** Optional per-row classes for state surfaces such as an unread tint. */
  rowClassName?: (row: TData) => string | undefined;
  /** Optional classes applied to the outer table region. */
  className?: string;
}

const defaultPageSizeOptions = [10, 20, 50] as const;
const fallbackEmptyState = 'No records match the current criteria.';

function resolveUpdater<T>(updater: Updater<T>, previous: T): T {
  return typeof updater === 'function' ? (updater as (old: T) => T)(previous) : updater;
}

function alignmentClass(meta: MerchantDataTableColumnMeta | undefined) {
  if (meta?.align === 'center') return 'text-center';
  if (meta?.align === 'end') return 'text-right';
  return 'text-left';
}

function columnLabel<TData extends object>(
  column: Column<MerchantDataTableFeatures, TData, unknown>,
): string {
  const meta = column.columnDef.meta;
  if (meta?.label) return meta.label;
  if (typeof column.columnDef.header === 'string') return column.columnDef.header;
  return column.id.replaceAll('_', ' ');
}

function cellMinWidth(meta: MerchantDataTableColumnMeta | undefined) {
  if (!meta?.minWidth && !meta?.maxWidth) return undefined;
  return {
    minWidth: meta.minWidth,
    ...(meta.maxWidth ? { maxWidth: meta.maxWidth } : null),
  };
}

function stickyClass(enabled: boolean, isFirst: boolean) {
  return enabled && isFirst ? 'sticky left-0 z-10 border-r bg-card' : undefined;
}

function eventStartedInInteractiveControl(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(
      target.closest(
        'a,button,input,select,textarea,summary,[role="button"],[role="link"],[data-row-interaction-stop]',
      ),
    )
  );
}

function visibleColumnCount<TData extends object>(
  columns: Array<Column<MerchantDataTableFeatures, TData, unknown>>,
) {
  return Math.max(columns.length, 1);
}

function rowRangeCopy(start: number, end: number, total: number | undefined) {
  return `Showing ${formatResultRange(start, end, total)}`;
}

function paginationStateFrom(
  pagination: MerchantDataTablePaginationConfig | false | undefined,
  internal: PaginationState,
): PaginationState {
  if (!pagination) return internal;
  return {
    pageIndex: pagination.pageIndex ?? internal.pageIndex,
    pageSize: pagination.pageSize ?? internal.pageSize,
  };
}

interface HorizontalScrollState {
  canScroll: boolean;
  atStart: boolean;
  atEnd: boolean;
}

const initialHorizontalScrollState: HorizontalScrollState = {
  canScroll: false,
  atStart: true,
  atEnd: true,
};

function readHorizontalScrollState(viewport: HTMLElement): HorizontalScrollState {
  const remaining = viewport.scrollWidth - viewport.clientWidth - viewport.scrollLeft;
  return {
    canScroll: viewport.scrollWidth > viewport.clientWidth + 1,
    atStart: viewport.scrollLeft <= 1,
    atEnd: remaining <= 1,
  };
}

function cardCells<TData extends object>(row: Row<MerchantDataTableFeatures, TData>) {
  const cells = row.getVisibleCells();
  const visible = cells.filter((cell) => cell.column.columnDef.meta?.mobilePriority !== 'hidden');
  const primary =
    visible.find((cell) => cell.column.columnDef.meta?.mobilePriority === 'primary') ?? visible[0];
  return {
    primary,
    secondary: visible.filter((cell) => cell.id !== primary?.id),
  };
}

/**
 * Renders the reusable admin data table with controlled or client-side table behavior.
 *
 * @template TData - Route-owned row object type.
 * @param props - Component props.
 * @param props.columns - Stable strongly typed column definitions owned by the route.
 * @param props.data - Rows already validated and selected by the caller.
 * @param props.caption - Accessible table caption.
 * @param props.ariaLabel - Optional aria label used when caption copy is omitted.
 * @param props.isLoading - Whether rows are being loaded.
 * @param props.loadingRowCount - Number of skeleton rows shown while loading.
 * @param props.emptyState - Empty-state content shown after loading completes with no rows.
 * @param props.banner - Optional degraded/partial-data banner owned by the caller.
 * @param props.toolbar - Optional route-owned filters and actions.
 * @param props.search - Search control configuration or `false` to hide search.
 * @param props.pagination - Pagination configuration or `false` for unpaginated tables.
 * @param props.sorting - Sorting configuration or `false` to disable sorting.
 * @param props.filtering - Optional route-controlled column-filter state.
 * @param props.columnVisibility - Column visibility control configuration.
 * @param props.mobileLayout - Narrow-viewport presentation mode.
 * @param props.stickyFirstColumn - Whether the first column remains visible during horizontal scrolling.
 * @param props.stickyHeader - Whether headers remain visible during vertical page scrolling.
 * @param props.density - Row density for operational scanning.
 * @param props.onRowClick - Called when a row is activated by pointer, Enter, or Space.
 * @param props.rowClickLabel - Accessible activation text rendered inside the row content.
 * @param props.className - Optional classes applied to the outer table region.
 * @returns A responsive operational data table with toolbar, semantic table/card content, states, and pagination.
 *
 * @remarks
 * Use the default horizontal table for comparison-heavy records. Use `mobileLayout="cards"` only
 * where stacked records are a better narrow-screen task than cross-row comparison. Server mode
 * never fabricates totals: unknown counts remain explicit in the rendered pagination copy.
 */
export function MerchantDataTable<TData extends object>({
  columns,
  data,
  caption,
  ariaLabel,
  isLoading = false,
  loadingRowCount = 5,
  emptyState,
  banner,
  toolbar,
  search,
  pagination,
  sorting,
  filtering,
  columnVisibility = true,
  mobileLayout = 'table',
  stickyFirstColumn = false,
  stickyHeader = false,
  density = 'comfortable',
  onRowClick,
  rowClickLabel,
  rowClassName,
  className,
}: MerchantDataTableProps<TData>) {
  const paginationEnabled = pagination !== false;
  const paginationConfig = paginationEnabled ? (pagination ?? {}) : undefined;
  const manualPagination = paginationConfig?.mode === 'server';
  const [internalPagination, setInternalPagination] = useState<PaginationState>({
    pageIndex: paginationConfig?.pageIndex ?? 0,
    pageSize: paginationConfig?.pageSize ?? 10,
  });
  const paginationState = paginationStateFrom(paginationConfig, internalPagination);

  const sortingEnabled = sorting !== false;
  const [internalSorting, setInternalSorting] = useState<SortingState>(
    sortingEnabled ? (sorting?.defaultState ?? []) : [],
  );
  const sortingState = sortingEnabled ? (sorting?.state ?? internalSorting) : [];

  const searchConfig = search === false ? undefined : search;
  const [internalGlobalFilter, setInternalGlobalFilter] = useState(
    searchConfig?.defaultValue ?? '',
  );
  const globalFilter = searchConfig ? (searchConfig.value ?? internalGlobalFilter) : '';

  const [internalColumnFilters, setInternalColumnFilters] = useState<ColumnFiltersState>(
    filtering?.defaultState ?? [],
  );
  const columnFiltersState = filtering?.state ?? internalColumnFilters;

  const visibilityConfig =
    typeof columnVisibility === 'object' && columnVisibility !== null
      ? columnVisibility
      : undefined;
  const [internalColumnVisibility, setInternalColumnVisibility] = useState<ColumnVisibilityState>(
    visibilityConfig?.defaultState ?? {},
  );
  const columnVisibilityState = visibilityConfig?.state ?? internalColumnVisibility;

  const table = useTable({
    features: adminDataTableFeatures,
    columns,
    data,
    state: {
      columnFilters: columnFiltersState,
      columnVisibility: columnVisibilityState,
      globalFilter,
      pagination: paginationState,
      sorting: sortingState,
    },
    enableSorting: sortingEnabled,
    enableGlobalFilter: search !== false,
    manualFiltering: Boolean(searchConfig?.manualFiltering || filtering?.manualFiltering),
    manualPagination,
    manualSorting: sortingEnabled ? Boolean(sorting?.manualSorting) : false,
    pageCount: paginationConfig?.pageCount,
    rowCount: paginationConfig?.rowCount,
    globalFilterFn: 'includesString',
    onColumnFiltersChange: (updater) => {
      const next = resolveUpdater(updater, columnFiltersState);
      if (filtering?.state === undefined) setInternalColumnFilters(next);
      filtering?.onStateChange?.(next);
    },
    onColumnVisibilityChange: (updater) => {
      const next = resolveUpdater(updater, columnVisibilityState);
      if (!visibilityConfig?.state) setInternalColumnVisibility(next);
      visibilityConfig?.onStateChange?.(next);
    },
    onGlobalFilterChange: (updater) => {
      const next = resolveUpdater(updater, globalFilter);
      const nextText = next == null ? '' : String(next);
      if (searchConfig?.value === undefined) setInternalGlobalFilter(nextText);
      searchConfig?.onValueChange?.(nextText);
    },
    onPaginationChange: (updater) => {
      const next = resolveUpdater(updater, paginationState);
      if (paginationConfig?.pageIndex === undefined || paginationConfig.pageSize === undefined) {
        setInternalPagination(next);
      }
      paginationConfig?.onPaginationChange?.(next);
    },
    onSortingChange: (updater) => {
      const next = resolveUpdater(updater, sortingState);
      if (!sorting || sorting.state === undefined) setInternalSorting(next);
      if (sorting) sorting.onStateChange?.(next);
    },
  });

  const leafColumns = table.getVisibleLeafColumns();
  const columnCount = visibleColumnCount(leafColumns);
  const rows = paginationEnabled ? table.getRowModel().rows : table.getPrePaginatedRowModel().rows;
  const processedRowCount = manualPagination
    ? paginationConfig?.rowCount
    : table.getPrePaginatedRowModel().rows.length;
  const hasRows = rows.length > 0;
  const showToolbar = search !== false || toolbar || columnVisibility !== false;
  const useCards = mobileLayout === 'cards';
  const compactCellClass = density === 'compact' ? 'px-2 py-1.5 text-xs' : undefined;
  const pageSizeOptions = Array.from(
    new Set([
      ...(paginationConfig?.pageSizeOptions ?? defaultPageSizeOptions),
      paginationState.pageSize,
    ]),
  )
    .filter((size) => Number.isFinite(size) && size > 0)
    .sort((a, b) => a - b);
  const pageCount = paginationEnabled ? table.getPageCount() : 1;
  const currentPage = paginationState.pageIndex + 1;
  const firstVisibleRow = hasRows ? paginationState.pageIndex * paginationState.pageSize + 1 : 0;
  const lastVisibleRow = hasRows ? firstVisibleRow + rows.length - 1 : 0;
  const totalCopy = rowRangeCopy(firstVisibleRow, lastVisibleRow, processedRowCount);

  const skeletonRows = useMemo(
    () => Array.from({ length: Math.max(loadingRowCount, 1) }, (_, index) => index),
    [loadingRowCount],
  );
  const rowsPerPageLabelId = useId();
  const tableRegionRef = useRef<HTMLDivElement>(null);
  // After a page replacement the results region is scrolled and focused at
  // its beginning so the new result set is never presented off-screen.
  const { containerProps: pagedResultsProps } = usePagedResultsFocus(
    paginationState.pageIndex,
  );
  const [horizontalScroll, setHorizontalScroll] = useState(initialHorizontalScrollState);

  useEffect(() => {
    const region = tableRegionRef.current;
    const viewport = region?.querySelector<HTMLElement>('[data-slot="table-container"]');
    if (!viewport) return undefined;

    const update = () => setHorizontalScroll(readHorizontalScrollState(viewport));
    update();
    viewport.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);

    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(update);
      resizeObserver.observe(viewport);
    }

    return () => {
      viewport.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      resizeObserver?.disconnect();
    };
  }, [columnCount, data.length, mobileLayout, rows.length]);

  return (
    <div className={cn('min-w-0 space-y-3', className)} data-slot="merchant-data-table">
      {banner}

      {showToolbar ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center">
            {search !== false ? (
              <div className="relative min-w-0 sm:max-w-sm sm:flex-1">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  aria-label={searchConfig?.label ?? 'Filter table records'}
                  className="h-11 pl-9 sm:h-7"
                  onChange={(event) => table.setGlobalFilter(event.target.value)}
                  placeholder={searchConfig?.placeholder ?? 'Filter records'}
                  type="search"
                  value={globalFilter}
                />
              </div>
            ) : null}
            {toolbar ? (
              <div className="flex min-w-0 flex-wrap items-center gap-2">{toolbar}</div>
            ) : null}
          </div>

          {columnVisibility !== false ? (
            <span className={useCards ? 'hidden sm:contents' : 'contents'}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <MerchantButton type="button" variant="outline">
                  <Columns3 aria-hidden="true" />
                  Columns
                </MerchantButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuLabel>Toggle columns</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {table
                  .getAllLeafColumns()
                  .filter((column) => column.getCanHide())
                  .map((column) => (
                    <DropdownMenuCheckboxItem
                      checked={column.getIsVisible()}
                      key={column.id}
                      onCheckedChange={(checked) => column.toggleVisibility(Boolean(checked))}
                      onSelect={(event) => event.preventDefault()}
                    >
                      {columnLabel(column)}
                    </DropdownMenuCheckboxItem>
                  ))}
              </DropdownMenuContent>
            </DropdownMenu>
            </span>
          ) : null}
        </div>
      ) : null}

      <div {...pagedResultsProps} className="space-y-3 outline-none">
      {useCards ? (
        <div className="space-y-3 md:hidden" data-testid="merchant-data-table-mobile-cards">
          {isLoading
            ? skeletonRows.map((row) => (
                <div className="space-y-3 rounded-xl border bg-card p-4" key={row}>
                  <Skeleton className="h-5 w-2/5" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-4/5" />
                </div>
              ))
            : null}

          {!isLoading && hasRows
            ? rows.map((row) => {
                const { primary, secondary } = cardCells(row);
                return (
                  <article
                    className={cn(
                      'rounded-xl border bg-card p-4 shadow-xs',
                      onRowClick &&
                        'cursor-pointer transition-colors focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
                      rowClassName?.(row.original),
                    )}
                    key={row.id}
                    onClick={
                      onRowClick
                        ? (event) => {
                            if (!eventStartedInInteractiveControl(event.target)) {
                              onRowClick(row.original);
                            }
                          }
                        : undefined
                    }
                    onKeyDown={
                      onRowClick
                        ? (event) => {
                            if (
                              (event.key === 'Enter' || event.key === ' ') &&
                              !eventStartedInInteractiveControl(event.target)
                            ) {
                              event.preventDefault();
                              onRowClick(row.original);
                            }
                          }
                        : undefined
                    }
                    tabIndex={onRowClick ? 0 : undefined}
                  >
                    {onRowClick && rowClickLabel ? (
                      <span className="sr-only">{rowClickLabel(row.original)}</span>
                    ) : null}
                    {primary ? (
                      <div className="mb-3 min-w-0 text-xs leading-6 font-semibold break-words">
                        <table.FlexRender cell={primary} />
                      </div>
                    ) : null}
                    <dl className="space-y-2.5">
                      {secondary.map((cell) => (
                        <div className="grid grid-cols-[minmax(7rem,38%)_1fr] gap-3" key={cell.id}>
                          <dt className="min-w-0 text-xs leading-5 font-medium break-words text-muted-foreground">
                            {columnLabel(cell.column)}
                          </dt>
                          <dd className="min-w-0 text-xs leading-5 break-words">
                            <table.FlexRender cell={cell} />
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </article>
                );
              })
            : null}

          {!isLoading && !hasRows ? (
            <div className="rounded-xl border border-dashed bg-card px-4 py-8 text-center text-xs text-muted-foreground">
              {emptyState ?? fallbackEmptyState}
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        className={cn(
          'relative min-w-0 overflow-hidden rounded-xl border bg-card shadow-xs',
          useCards && 'max-md:hidden',
        )}
        data-can-scroll={horizontalScroll.canScroll || undefined}
        ref={tableRegionRef}
      >
        <Table
          className="text-xs"
          aria-label={caption ? undefined : (ariaLabel ?? 'Administrative data table')}
        >
          {caption ? <TableCaption className="sr-only">{caption}</TableCaption> : null}
          <TableHeader
            className={cn(
              'bg-muted/45',
              stickyHeader && '[&_th]:sticky [&_th]:top-0 [&_th]:z-20 [&_th]:bg-muted/95',
            )}
          >
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow className="hover:bg-transparent" key={headerGroup.id}>
                {headerGroup.headers.map((header, index) => {
                  const meta = header.column.columnDef.meta;
                  const canSort = sortingEnabled && header.column.getCanSort();
                  const sorted = sortingEnabled ? header.column.getIsSorted() : false;
                  return (
                    <TableHead
                      aria-sort={
                        sorted === 'asc'
                          ? 'ascending'
                          : sorted === 'desc'
                            ? 'descending'
                            : undefined
                      }
                      className={cn(
                        alignmentClass(meta),
                        stickyClass(stickyFirstColumn, index === 0),
                        density === 'compact' && 'h-9 px-2.5',
                      )}
                      key={header.id}
                      style={cellMinWidth(meta)}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          aria-label={`Sort by ${columnLabel(header.column)}`}
                          className="inline-flex min-h-7 items-center gap-1.5 rounded-md font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring"
                          onClick={header.column.getToggleSortingHandler()}
                          type="button"
                        >
                          <table.FlexRender header={header} />
                          {sorted === 'asc' ? (
                            <ArrowUp aria-hidden="true" className="size-3.5" />
                          ) : sorted === 'desc' ? (
                            <ArrowDown aria-hidden="true" className="size-3.5" />
                          ) : (
                            <ArrowUpDown
                              aria-hidden="true"
                              className="size-3.5 text-muted-foreground/70"
                            />
                          )}
                        </button>
                      ) : (
                        <table.FlexRender header={header} />
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {isLoading
              ? skeletonRows.map((row) => (
                  <TableRow key={`loading-${row}`}>
                    {leafColumns.map((column, index) => (
                      <TableCell
                        className={cn(
                          alignmentClass(column.columnDef.meta),
                          compactCellClass,
                          stickyClass(stickyFirstColumn, index === 0),
                        )}
                        key={column.id}
                      >
                        <Skeleton className="h-4 w-4/5" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              : null}

            {!isLoading && hasRows
              ? rows.map((row) => (
                  <TableRow
                    className={cn(
                      onRowClick &&
                        'cursor-pointer focus-visible:bg-muted/70 focus-visible:outline-none',
                      rowClassName?.(row.original),
                    )}
                    key={row.id}
                    onClick={
                      onRowClick
                        ? (event) => {
                            if (!eventStartedInInteractiveControl(event.target)) {
                              onRowClick(row.original);
                            }
                          }
                        : undefined
                    }
                    onKeyDown={
                      onRowClick
                        ? (event) => {
                            if (
                              (event.key === 'Enter' || event.key === ' ') &&
                              !eventStartedInInteractiveControl(event.target)
                            ) {
                              event.preventDefault();
                              onRowClick(row.original);
                            }
                          }
                        : undefined
                    }
                    tabIndex={onRowClick ? 0 : undefined}
                  >
                    {row.getVisibleCells().map((cell, index) => (
                      <TableCell
                        className={cn(
                          alignmentClass(cell.column.columnDef.meta),
                          compactCellClass,
                          stickyClass(stickyFirstColumn, index === 0),
                          cell.column.columnDef.meta?.wrap ? 'whitespace-normal' : undefined,
                        )}
                        key={cell.id}
                        style={cellMinWidth(cell.column.columnDef.meta)}
                      >
                        {index === 0 && onRowClick && rowClickLabel ? (
                          <span className="sr-only">{rowClickLabel(row.original)}</span>
                        ) : null}
                        <table.FlexRender cell={cell} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              : null}

            {!isLoading && !hasRows ? (
              <TableRow className="hover:bg-transparent">
                <TableCell className="h-28 text-center whitespace-normal" colSpan={columnCount}>
                  <div className="text-xs text-muted-foreground">
                    {emptyState ?? fallbackEmptyState}
                  </div>
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
        {horizontalScroll.canScroll && !horizontalScroll.atStart ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-card to-transparent"
          />
        ) : null}
        {horizontalScroll.canScroll && !horizontalScroll.atEnd ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-card to-transparent"
          />
        ) : null}
      </div>
      </div>

      {paginationEnabled ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {totalCopy}
          </p>
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            <div className="flex items-center gap-2">
              <span
                className="text-xs whitespace-nowrap text-muted-foreground"
                id={rowsPerPageLabelId}
              >
                Rows
              </span>
              <Select
                onValueChange={(value) => table.setPageSize(Number(value))}
                value={String(paginationState.pageSize)}
              >
                <SelectTrigger
                  aria-labelledby={rowsPerPageLabelId}
                  className="min-h-11 w-20 sm:min-h-7"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {pageSizeOptions.map((size) => (
                    <SelectItem key={size} value={String(size)}>
                      {size}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p className="min-w-20 text-center text-xs text-muted-foreground">
              {pageCount > 0 ? `Page ${currentPage} of ${pageCount}` : `Page ${currentPage}`}
            </p>
            <div className="flex items-center gap-1">
              <MerchantButton
                aria-label="Go to first page"
                className="size-11 sm:size-8"
                disabled={!table.getCanPreviousPage()}
                onClick={() => table.firstPage()}
                size="icon"
                type="button"
                variant="outline"
              >
                <ChevronsLeft aria-hidden="true" />
              </MerchantButton>
              <MerchantButton
                aria-label="Go to previous page"
                className="size-11 sm:size-8"
                disabled={!table.getCanPreviousPage()}
                onClick={() => table.previousPage()}
                size="icon"
                type="button"
                variant="outline"
              >
                <ChevronLeft aria-hidden="true" />
              </MerchantButton>
              <MerchantButton
                aria-label="Go to next page"
                className="size-11 sm:size-8"
                disabled={!table.getCanNextPage()}
                onClick={() => table.nextPage()}
                size="icon"
                type="button"
                variant="outline"
              >
                <ChevronRight aria-hidden="true" />
              </MerchantButton>
              <MerchantButton
                aria-label="Go to last page"
                className="size-11 sm:size-8"
                disabled={!table.getCanLastPage()}
                onClick={() => table.lastPage()}
                size="icon"
                type="button"
                variant="outline"
              >
                <ChevronsRight aria-hidden="true" />
              </MerchantButton>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
