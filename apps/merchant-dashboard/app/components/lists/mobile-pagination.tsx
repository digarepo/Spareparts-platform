/**
 * Shared mobile list pagination.
 *
 * @remarks
 * - **Scope:** merchant-dashboard mobile card lists below the desktop table
 *   breakpoint.
 * - **Invariants:** renders only when more than one page exists; controls
 *   never appear disabled for a single page; touch targets stay at least
 *   44px; state is server-driven through the route URL.
 */
export interface MobilePaginationProps {
  /** Accessible nav label, for example `Payment pages`. */
  label: string;
  /** Current zero-based page index. */
  pageIndex: number;
  /** Total page count from the authoritative response. */
  totalPages: number;
  /**
   * Meaningful range label such as `21-40 of 81`, announced politely so the
   * updated result set is perceptible without reading the page counter.
   */
  range?: string;
  /** Page change handler owned by the route. */
  onPageChange: (pageIndex: number) => void;
}

/**
 * Renders bounded Previous/Next pagination for mobile card lists.
 *
 * @param props - Component props.
 * @returns The pagination nav, or null when one page or less exists.
 */
export function MobilePagination({ label, pageIndex, totalPages, range, onPageChange }: MobilePaginationProps) {
  if (totalPages <= 1) return null;
  return (
    <nav aria-label={label} className="mt-3 flex items-center justify-between">
      <button
        type="button"
        disabled={pageIndex === 0}
        onClick={() => onPageChange(pageIndex - 1)}
        className="min-h-11 rounded-lg border border-border bg-card px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70 disabled:opacity-50"
      >
        Previous
      </button>
      <span className="text-sm text-muted-foreground" aria-live="polite">
        {range ?? `Page ${pageIndex + 1} of ${totalPages}`}
      </span>
      <button
        type="button"
        disabled={pageIndex + 1 >= totalPages}
        onClick={() => onPageChange(pageIndex + 1)}
        className="min-h-11 rounded-lg border border-border bg-card px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70 disabled:opacity-50"
      >
        Next
      </button>
    </nav>
  );
}
