import { useEffect, useMemo, useRef, useState } from 'react';
import { Form, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Input } from '@spareparts/ui/components/ui/input';

import { api } from '../lib/api';
import { ProductListViewSchema, type ProductListView } from '../lib/contracts';
import { queryKeys } from '../lib/query';
import { ROUTES } from './nav';

/**
 * Header search box with suggestions (STOREUI12-022).
 *
 * @remarks
 * - **Scope:** storefront shell.
 * - **Invariants:** suggestions are non-authoritative discovery hints —
 *   debounced, capped, and safe under search failure (the box keeps
 *   working as a plain form). Keyboard: ↑/↓ move, Enter selects, Esc
 *   closes.
 */
export function SearchBox() {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const boxRef = useRef<HTMLDivElement>(null);
  const listId = 'header-search-suggestions';

  const debounced = useDebouncedValue(query.trim(), 300);
  const enabled = debounced.length >= 2;

  const suggestions = useQuery({
    queryKey: queryKeys.products('marketplace', { search: debounced, limit: 5 }),
    enabled,
    queryFn: () =>
      api.get<ProductListView>(
        `/catalog/products?status=published&search=${encodeURIComponent(debounced)}&limit=5`,
        { actorKind: 'public' },
        ProductListViewSchema,
      ),
    staleTime: 30_000,
  });

  const items = useMemo(() => suggestions.data?.products ?? [], [suggestions.data]);

  // Close on outside interaction.
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  const goToProduct = (productId: string) => {
    setOpen(false);
    setQuery('');
    void navigate(ROUTES.product(productId));
  };

  return (
    <div ref={boxRef} className="relative flex-1">
      <Form action={ROUTES.search} method="get" role="search" onSubmit={() => setOpen(false)}>
        <label htmlFor="header-search" className="sr-only">
          Search parts
        </label>
        <Input
          id="header-search"
          name="q"
          type="search"
          placeholder="Search parts…"
          autoComplete="off"
          value={query}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActiveIndex(-1);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActiveIndex((i) => Math.min(i + 1, items.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActiveIndex((i) => Math.max(i - 1, -1));
            } else if (e.key === 'Escape') {
              setOpen(false);
              setActiveIndex(-1);
            } else if (e.key === 'Enter' && activeIndex >= 0 && items[activeIndex]) {
              e.preventDefault();
              goToProduct(items[activeIndex].id);
            }
          }}
          className="h-9 w-full max-w-md bg-transparent px-3 text-sm"
        />
      </Form>

      {open && enabled && suggestions.isError && (
        <div
          role="status"
          className="absolute left-0 top-full z-50 mt-1 w-full max-w-md rounded-md border border-border bg-popover px-3 py-2 text-xs text-muted-foreground shadow-md"
        >
          Suggestions are unavailable. Press Enter to search normally.
        </div>
      )}
      {open && enabled && items.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Non-authoritative search suggestions"
          className="absolute left-0 top-full z-50 mt-1 w-full max-w-md overflow-hidden rounded-md border border-border bg-popover shadow-md"
        >
          <li className="border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
            Suggestions are discovery hints, not final availability.
          </li>
          {items.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === activeIndex}>
              <button
                type="button"
                id={`${listId}-${i}`}
                onMouseEnter={() => setActiveIndex(i)}
                onClick={() => goToProduct(p.id)}
                className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm ${
                  i === activeIndex ? 'bg-accent text-foreground' : 'text-foreground'
                }`}
              >
                <span className="truncate">{p.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}
