import { useSearchParams } from 'react-router';
import { Button } from '@spareparts/ui/components/ui/button';

import type { TaxonomyView } from '../../../lib/contracts';

/**
 * Search filters (STOREUI12-031).
 *
 * @remarks
 * - **Scope:** search results surface.
 * - **Invariants:** filter state lives in the URL — the component only
 *   reads/writes `searchParams`, so SSR and hydration stay consistent.
 */
export function SearchFilters({ taxonomies }: { taxonomies: TaxonomyView[] }) {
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
    <div
      className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
      role="group"
      aria-label="Filters"
    >
      <span className="text-xs font-medium text-muted-foreground">Category</span>
      <Button
        type="button"
        variant={active === '' ? 'secondary' : 'outline'}
        onClick={() => update('')}
        aria-pressed={active === ''}
        className="min-h-9 shrink-0 rounded-full px-4 text-sm"
      >
        All
      </Button>
      {taxonomies.map((t) => (
        <Button
          key={t.id}
          type="button"
          variant={active === t.id ? 'secondary' : 'outline'}
          onClick={() => update(t.id)}
          aria-pressed={active === t.id}
          className="min-h-9 shrink-0 rounded-full px-4 text-sm"
        >
          {t.label}
        </Button>
      ))}
    </div>
  );
}
