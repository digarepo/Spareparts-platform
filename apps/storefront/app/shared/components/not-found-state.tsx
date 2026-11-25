import { Link } from 'react-router';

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
      <p className="text-4xl font-bold tracking-tight text-muted-foreground">
        404
      </p>
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      <p className="text-sm text-muted-foreground">{message}</p>
      <Link
        to="/"
        className="mt-2 inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
      >
        Back to shop
      </Link>
    </div>
  );
}
