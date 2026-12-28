/**
 * Shared paged-results contracts for merchant lists.
 *
 * @remarks
 * - **Scope:** merchant-dashboard list surfaces (shared table pagination and
 *   mobile card lists using `MobilePagination`).
 * - **Invariants:** after a page replacement the viewport presents the
 *   beginning of the new result set and focus moves to the results region;
 *   the visible range label stays meaningful on first, intermediate, final
 *   and empty pages.
 */

import { useEffect, useRef, type RefObject } from 'react';

/**
 * Formats a result range such as `1-20 of 81`.
 *
 * @param start - One-based index of the first visible row, or 0 when empty.
 * @param end - One-based index of the last visible row, or 0 when empty.
 * @param total - Authoritative total, or undefined when unknown.
 * @returns A range label; a single-row page reads `81 of 81` rather than
 * the redundant `81-81 of 81`.
 */
export function formatResultRange(start: number, end: number, total: number | undefined) {
  if (total === undefined || total < 0) {
    return start === end ? `${start}` : `${start}-${end}`;
  }
  if (total === 0) return '0 of 0';
  return start === end ? `${start} of ${total}` : `${start}-${end} of ${total}`;
}

/**
 * Returns a ref for the paged results container. When `pageIndex` changes,
 * the container's top is brought into view (unless already visible) and
 * focus moves to it for keyboard continuity. The first render never
 * scrolls or steals focus.
 *
 * The container receives `tabIndex={-1}` via `containerProps` so it is a
 * valid programmatic focus target without entering the tab order.
 */
export function usePagedResultsFocus(
  pageIndex: number,
): { containerProps: { ref: RefObject<HTMLDivElement | null>; tabIndex: number } } {
  const ref = useRef<HTMLDivElement | null>(null);
  const firstRender = useRef(true);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const node = ref.current;
    if (!node) return;
    const top = node.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight) {
      node.scrollIntoView({ block: 'start' });
    }
    node.focus({ preventScroll: true });
  }, [pageIndex]);

  return { containerProps: { ref, tabIndex: -1 } };
}
