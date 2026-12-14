import { useSearchParams } from 'react-router';
import { Button } from '@spareparts/ui/components/ui/button';

/** URL-backed pagination for catalog result pages. */
export function Pagination({
  pageSize,
  resultCount,
  totalPages,
}: {
  pageSize: number;
  resultCount: number;
  totalPages?: number;
}) {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const hasPrev = page > 1;
  const hasNext = totalPages !== undefined ? page < totalPages : resultCount >= pageSize;

  if (!hasPrev && !hasNext) return null;

  const go = (next: number) => {
    const nextParams = new URLSearchParams(params);
    if (next <= 1) nextParams.delete('page');
    else nextParams.set('page', String(next));
    setParams(nextParams);
  };

  return (
    <nav aria-label="Pagination" className="flex items-center justify-center gap-3">
      <Button
        type="button"
        variant="outline"
        disabled={!hasPrev}
        onClick={() => go(page - 1)}
        className="min-h-10 sm:min-h-9"
      >
        Previous
      </Button>
      <span className="text-sm text-muted-foreground">Page {page}</span>
      <Button
        type="button"
        variant="outline"
        disabled={!hasNext}
        onClick={() => go(page + 1)}
        className="min-h-10 sm:min-h-9"
      >
        Next
      </Button>
    </nav>
  );
}
