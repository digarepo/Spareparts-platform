/**
 * Shared product selection step for the guided inventory task workspaces
 * (sell, receive, count).
 *
 * @remarks
 * - **Scope:** merchant-dashboard guided task routes below and above the
 *   desktop breakpoint; the composition is mobile-first.
 * - **Authority:** the list renders operational inventory contract rows only.
 * - **Invariants:** deep-linked variant preselection applies only when the
 *   variant is verifiably present in the loaded inventory; anything else
 *   falls back to honest manual selection with an explanatory note.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

import { Loader2, Search } from 'lucide-react';

import type { MerchantInventoryItem } from '../../lib/inventory';
import { useMerchantInventoryListQuery } from '../../lib/inventory';

function units(value: number): string {
  return value.toLocaleString();
}

export interface VariantSelectionState {
  /** Items matching the current search filter. */
  items: MerchantInventoryItem[];
  /** Full unfiltered item list once loaded. */
  allItems: MerchantInventoryItem[];
  isPending: boolean;
  isError: boolean;
  refetch: () => void;
  search: string;
  setSearch: (value: string) => void;
  /** True when a deep-linked variant could not be matched. */
  preselectMiss: boolean;
  clearPreselectMiss: () => void;
  /** Rearms one-shot preselection when the workspace starts a fresh operation. */
  resetPreselection: () => void;
}

/**
 * Drives the inventory list query, search filtering and one-shot deep-link
 * variant preselection shared by every guided inventory workspace.
 *
 * @param options.filter - Narrows which items are eligible for the task.
 * @param options.onPreselected - Called once when the deep-linked variant is
 *   verifiably present; the workspace advances past manual selection.
 */
export function useVariantSelection(options: {
  filter?: (item: MerchantInventoryItem) => boolean;
  onPreselected: (item: MerchantInventoryItem) => void;
}): VariantSelectionState {
  const [searchParams, setSearchParams] = useSearchParams();
  const preselectVariant = searchParams.get('variant');
  const [search, setSearch] = useState('');
  const [preselectMiss, setPreselectMiss] = useState(false);
  const listQuery = useMerchantInventoryListQuery({ pageSize: 100 });

  const allItems = useMemo(() => {
    const all = listQuery.data?.items ?? [];
    return options.filter ? all.filter(options.filter) : all;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listQuery.data]);

  const items = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return allItems;
    return allItems.filter((item) =>
      `${item.productName} ${item.variantName} ${item.sku}`.toLowerCase().includes(term),
    );
  }, [allItems, search]);

  const onPreselected = options.onPreselected;
  const preselectApplied = useRef(false);
  useEffect(() => {
    if (!preselectVariant || preselectApplied.current) return;
    const all = listQuery.data?.items;
    if (!all) return;
    preselectApplied.current = true;
    const match = all.find(
      (item) => item.catalogVariantId === preselectVariant && (!options.filter || options.filter(item)),
    );
    if (match) {
      onPreselected(match);
    } else {
      setPreselectMiss(true);
    }
    const next = new URLSearchParams(searchParams);
    next.delete('variant');
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preselectVariant, listQuery.data]);

  return {
    items,
    allItems,
    isPending: listQuery.isPending,
    isError: listQuery.isError,
    refetch: () => void listQuery.refetch(),
    search,
    setSearch,
    preselectMiss,
    clearPreselectMiss: () => setPreselectMiss(false),
    resetPreselection: () => {
      preselectApplied.current = false;
      setPreselectMiss(false);
    },
  };
}

/**
 * Renders the shared select step: search input, honest loading/error states,
 * and the product list leading with name, variant and available count.
 */
export function VariantSelectStep({
  selection,
  heading,
  subheading,
  emptyCopy,
  onSelect,
}: {
  selection: VariantSelectionState;
  heading: string;
  subheading: string;
  emptyCopy: { noMatch: string; noStock: string };
  onSelect: (item: MerchantInventoryItem) => void;
}) {
  return (
    <>
      <h1 className="text-xl font-semibold tracking-tight">{heading}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{subheading}</p>
      {selection.preselectMiss ? (
        <p
          className="mt-3 rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground"
          role="status"
        >
          The product you came from is not available for this task right now. Choose another
          product or check its stock first.
        </p>
      ) : null}
      <label htmlFor="variant-search" className="sr-only">
        Find a product
      </label>
      <div className="relative mt-4">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <input
          id="variant-search"
          inputMode="search"
          value={selection.search}
          onChange={(event) => selection.setSearch(event.target.value)}
          placeholder="Product name or SKU"
          autoComplete="off"
          className="min-h-12 w-full rounded-xl border border-input bg-card pl-9 pr-3 text-base outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
      </div>
      <div className="mt-3 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {selection.isPending ? (
          <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-4 animate-spin" /> Loading stock…
          </p>
        ) : null}
        {selection.isError ? (
          <div className="px-4 py-6" role="alert">
            <p className="text-sm font-medium">Stock could not be loaded</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Check your connection and try again. Nothing was recorded.
            </p>
            <button
              type="button"
              onClick={selection.refetch}
              className="mt-3 min-h-11 rounded-lg border border-border px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              Try again
            </button>
          </div>
        ) : null}
        {selection.items.map((item) => (
          <button
            key={item.inventoryId}
            type="button"
            onClick={() => onSelect(item)}
            className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left outline-none focus-visible:bg-accent active:bg-accent"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{item.productName}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {item.variantName} · {item.sku}
              </span>
            </span>
            <span className="flex-none text-right">
              <span className="block text-base font-semibold tabular-nums">
                {units(item.quantities.onHand)}
              </span>
              <span className="block text-xs text-muted-foreground">on hand</span>
            </span>
          </button>
        ))}
        {!selection.isPending && !selection.isError && selection.items.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground" role="status">
            {selection.search.trim() ? emptyCopy.noMatch : emptyCopy.noStock}
          </p>
        ) : null}
      </div>
    </>
  );
}
