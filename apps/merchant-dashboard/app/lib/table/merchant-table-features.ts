/**
 * Defines the shared TanStack Table feature set and column metadata contract for admin data tables.
 *
 * @remarks
 * - **Scope:** merchant-dashboard presentation.
 * - **Authority:** route-owned column definitions and data; this module never fetches or infers data.
 * - **Invariants:** features are registered explicitly, row processing is predictable, and responsive metadata is presentational only.
 */

import {
  columnFilteringFeature,
  columnVisibilityFeature,
  createColumnHelper,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFn_includesString,
  globalFilteringFeature,
  rowPaginationFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_text,
  tableFeatures,
  type RowData,
} from '@tanstack/react-table';

/**
 * Responsive and alignment metadata available to admin table column definitions.
 */
export interface MerchantDataTableColumnMeta {
  /** Accessible plain-text label used in mobile cards and column visibility controls. */
  label?: string;
  /** Controls whether a field is prominent, secondary, or omitted from mobile cards. */
  mobilePriority?: 'primary' | 'secondary' | 'hidden';
  /** Horizontal alignment for header and cell content. */
  align?: 'start' | 'center' | 'end';
  /** Minimum readable column width used before horizontal scrolling occurs. */
  minWidth?: string;
  /**
   * Maximum width for truncatable text columns. Without a cap, table-auto
   * layout expands identity columns to full content width and forces the
   * whole table into horizontal scroll on desktop widths.
   */
  maxWidth?: string;
  /**
   * Identity columns may wrap to at most two lines instead of clipping under
   * the nowrap cell contract, so distinguishing product text stays readable
   * without opening the record.
   */
  wrap?: boolean;
}

/**
 * Shared explicit feature tree for admin data tables.
 *
 * Sorting, global filtering, pagination, filtered row models, and column visibility are enabled
 * once here so leaf routes compose consistent behavior instead of constructing divergent tables.
 */
export const adminDataTableFeatures = tableFeatures({
  columnFilteringFeature,
  columnVisibilityFeature,
  globalFilteringFeature,
  rowPaginationFeature,
  rowSortingFeature,
  filteredRowModel: createFilteredRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortedRowModel: createSortedRowModel(),
  filterFns: {
    includesString: filterFn_includesString,
  },
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    text: sortFn_text,
  },
  columnMeta: {} as MerchantDataTableColumnMeta,
});

/** Concrete shared feature type used by admin table columns and table instances. */
export type MerchantDataTableFeatures = typeof adminDataTableFeatures;

/**
 * Creates a strongly typed column helper bound to the shared admin feature tree.
 *
 * @template TData - Row object type owned by the calling route.
 * @returns A TanStack column helper with admin feature-aware types.
 */
export function createMerchantDataTableColumnHelper<TData extends RowData>() {
  return createColumnHelper<MerchantDataTableFeatures, TData>();
}
