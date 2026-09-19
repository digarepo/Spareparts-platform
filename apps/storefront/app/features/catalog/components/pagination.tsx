import { useSearchParams } from 'react-router';

/**
 * Pagination (STOREUI12-031).
 *
 * @remarks
 * - **Scope:** paginated catalog surfaces.
 * - **Invariants:** page state lives in the URL (`page` param) so SSR and
 *   hydration agree. The catalog list endpoint returns no total count —
 *   "Next" is offered when the current page came back full.
 */
export function Pagination({
  pageSize,
  resultCount,
}: {
  pageSize: number;
  resultCount: number;
}) {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const hasPrev = page > 1;
  const hasNext = resultCount >= pageSize;

  if (!hasPrev && !hasNext) return null;

  const go = (next: number) => {
    const p = new URLSearchParams(params);
    if (next <= 1) p.delete('page');
    else p.set('page', String(next));
    setParams(p);
  };

  return (
    <nav aria-label="Pagination" className="flex items-center justify-center gap-3">
      <button
        type="button"
        disabled={!hasPrev}
        onClick={() => go(page - 1)}
        className="inline-flex h-8 items-center rounded-md border border-border bg-card px-3 text-xs text-foreground hover:bg-accent disabled:opacity-40"
      >
        Previous
      </button>
      <span className="text-xs text-muted-foreground">Page {page}</span>
      <button
        type="button"
        disabled={!hasNext}
        onClick={() => go(page + 1)}
        className="inline-flex h-8 items-center rounded-md border border-border bg-card px-3 text-xs text-foreground hover:bg-accent disabled:opacity-40"
      >
        Next
      </button>
    </nav>
  );
}
