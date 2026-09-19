import { useSearchParams } from 'react-router';

import type { TaxonomyView } from '../../../lib/contracts';

/**
 * Search filters (STOREUI12-031).
 *
 * @remarks
 * - **Scope:** search results surface.
 * - **Invariants:** filter state lives in the URL — the component only
 *   reads/writes `searchParams`, so SSR and hydration stay consistent.
 */
export function SearchFilters({
  taxonomies,
}: {
  taxonomies: TaxonomyView[];
}) {
  const [params, setParams] = useSearchParams();
  const active = params.get('category') ?? '';

  const update = (taxonomyId: string) => {
    const next = new URLSearchParams(params);
    if (taxonomyId) next.set('category', taxonomyId);
    else next.delete('category');
    next.delete('page');
    setParams(next, { preventScrollReset: true });
  };

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
      <span className="text-xs font-medium text-muted-foreground">Category</span>
      <button
        type="button"
        onClick={() => update('')}
        aria-pressed={active === ''}
        className={`inline-flex h-7 items-center rounded-full border px-2.5 text-xs ${
          active === ''
            ? 'border-primary bg-accent text-foreground'
            : 'border-border bg-card text-muted-foreground hover:bg-accent'
        }`}
      >
        All
      </button>
      {taxonomies.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => update(t.id)}
          aria-pressed={active === t.id}
          className={`inline-flex h-7 items-center rounded-full border px-2.5 text-xs ${
            active === t.id
              ? 'border-primary bg-accent text-foreground'
              : 'border-border bg-card text-muted-foreground hover:bg-accent'
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
