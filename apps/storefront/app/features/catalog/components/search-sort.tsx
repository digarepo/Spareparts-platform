import { useSearchParams } from 'react-router';

/**
 * Search sort control (STOREUI12-031).
 *
 * @remarks
 * - **Scope:** search results surface.
 * - **Invariants:** sort state lives in the URL (`sort` param). Options
 *   are limited to what the catalog supports honestly — name ordering is
 *   applied to the fetched result set; a price sort requires the pricing
 *   domain and is intentionally absent.
 */
const OPTIONS = [
  { value: 'relevance', label: 'Relevance' },
  { value: 'name-asc', label: 'Name A to Z' },
  { value: 'name-desc', label: 'Name Z to A' },
] as const;

export type SearchSortValue = (typeof OPTIONS)[number]['value'];

export function SearchSort() {
  const [params, setParams] = useSearchParams();
  const value = (params.get('sort') as SearchSortValue) ?? 'relevance';

  const update = (next: string) => {
    const p = new URLSearchParams(params);
    if (next === 'relevance') p.delete('sort');
    else p.set('sort', next);
    p.delete('page');
    setParams(p, { preventScrollReset: true });
  };

  return (
    <div className="flex items-center gap-2">
      <label htmlFor="search-sort" className="text-xs font-medium text-muted-foreground">
        Sort
      </label>
      <select
        id="search-sort"
        value={value}
        onChange={(e) => update(e.target.value)}
        className="h-8 rounded-md border border-input bg-transparent px-2 text-xs text-foreground"
      >
        {OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
