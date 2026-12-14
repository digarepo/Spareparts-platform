import { Link } from 'react-router';
import { Button } from '@spareparts/ui/components/ui/button';

/**
 * Explicit 404 surface (STOREUI12-009).
 *
 * @remarks
 * - **Scope:** shared storefront error vocabulary.
 * - **Invariants:** rendered for missing routes/entities and by route
 *   error boundaries on 404 responses — never a blank screen.
 */
export function NotFoundState({
  title = 'Not found',
  message = "The page or item you're looking for doesn't exist.",
}: {
  title?: string;
  message?: string;
}) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-16 text-center">
      <p className="text-4xl font-bold tracking-tight text-muted-foreground">404</p>
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      <p className="text-sm text-muted-foreground">{message}</p>
      <Button asChild className="mt-2 min-h-10 px-4 text-sm">
        <Link to="/">Back to shop</Link>
      </Button>
    </div>
  );
}
